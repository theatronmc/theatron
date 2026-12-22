import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConflictException, HttpException, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type {
  Entitlement,
  StoreInstallFailure,
  StoreInstallOutcome,
  StoreKeys,
  StoreLibrary,
  StoreOwnedProduct,
} from "@apeyron-engineering/store-contract";
import { entitlementIdSchema, ITEM_DOCUMENT_PATH, signedManifestSchema } from "@apeyron-engineering/store-contract/schemas";
import { verifyFile, verifyManifest } from "@apeyron-engineering/store-contract/verify";
import type { OfficialItemCopy } from "../../AUTHORING_MODULE/services/item-product-copy.service.ts";
import { OfficialCopyInstaller } from "../../AUTHORING_MODULE/services/official-copy-installer.ts";
import { FileTooLarge } from "../../STORE_MODULE/http-store-client.ts";
import { StoreReadFailure } from "../../STORE_MODULE/http-store-source.ts";
import { StoreClient, StoreDeliveryRefusal } from "../../STORE_MODULE/ports/store-client.ts";
import { checkItemFiles, deliveredItem, fileLimit, type DeliveredItem } from "./store-item.ts";
import { StoreInstallRepository, type StoreInstallReceipt } from "./store-install.repository.ts";
import { StoreItemVersionRepository } from "./store-item-version.repository.ts";
import { StoreLinkService } from "./store-link.service.ts";

/** One version to install, and the entitlement that owns it. */
type Wanted = Entitlement & { version: number };

/** An attempt that installs nothing, for `reason`. */
class Refused extends Error {
  constructor(readonly reason: StoreInstallFailure, readonly digest?: string) {
    super(reason);
  }
}

function notLinked() {
  return new ConflictException({ code: "STORE_NOT_LINKED", message: "Connect this workspace to its store to install what it bought." });
}

/** Where an item's copy is made from: one copy per product per workspace, however often it is delivered. */
export const storeSourceRef = (productId: string) => `store-item:${productId}`;

/**
 * Installs what a workspace bought from its store, verified before anything is installed. Pulled on
 * demand, never pushed: the engine lists the workspace's entitlements, and for each item owned and
 * not installed reads the signed manifest of its newest version, checks it against the store's
 * published keys, downloads each file within its size limit into a private temporary folder and
 * checks its size and SHA-256, and only then installs the item through `ItemProductCopyService`: an
 * official copy, pinned to its version and locked.
 *
 * Nothing is installed from a version that fails any check; the receipt records why. A broken
 * download leaves only the temporary folder, which is removed. Installing twice changes nothing:
 * an installed product is skipped, and the copy is keyed by product. An installed copy keeps
 * working with the store unreachable; installing again needs the link. Updates to a newer owned
 * version are not pulled here.
 */
@Injectable()
export class StoreInstallService {
  private readonly logger = new Logger(StoreInstallService.name);
  /**
   * One sync per workspace at a time in this process: a second request gets the running one's
   * answer. Across processes, each product's install holds the database's lock
   * (`StoreInstallRepository.withInstallLock`), so a concurrent sync elsewhere downloads again
   * but never installs twice.
   */
  private readonly running = new Map<string, Promise<StoreInstallOutcome[]>>();

  constructor(
    private readonly links: StoreLinkService,
    private readonly receipts: StoreInstallRepository,
    private readonly versions: StoreItemVersionRepository,
    private readonly installer: OfficialCopyInstaller,
    @Optional() @Inject(StoreClient) private readonly store: StoreClient | null,
  ) {}

  /** What the workspace owns and what of it is installed; with the store unreachable, the local record. */
  async library(tenantId: string): Promise<StoreLibrary> {
    const receipts = await this.receipts.receipts();
    const token = this.store ? await this.links.credential(tenantId) : null;
    let owned: Entitlement[] | null = null;
    if (this.store && token) {
      try {
        owned = (await this.store.entitlements(token)).entitlements;
      } catch (error) {
        // The store's own answers (unreachable, a refused credential): the local record still answers.
        if (!(error instanceof HttpException)) throw error;
        this.logger.warn(`The store could not list what workspace ${tenantId} owns: ${String(error)}`);
      }
    }
    return { reachable: owned !== null, products: libraryOf(owned ?? [], receipts) };
  }

  /** Installs every item the workspace owns and has not installed. Needs the link. */
  sync(tenantId: string): Promise<StoreInstallOutcome[]> {
    const running = this.running.get(tenantId);
    if (running) return running;
    const work = this.syncOnce(tenantId).finally(() => this.running.delete(tenantId));
    this.running.set(tenantId, work);
    return work;
  }

  private async syncOnce(tenantId: string): Promise<StoreInstallOutcome[]> {
    if (!this.store) throw new ConflictException({ code: "STORE_OFF", message: "This engine has no store to install from." });
    const store = this.store;
    const token = await this.links.credential(tenantId);
    if (!token) throw notLinked();
    const { entitlements } = await store.entitlements(token);
    const installed = new Set(
      (await this.receipts.receipts()).filter(row => row.state === "installed").map(row => row.productId),
    );
    const wanted = toInstall(entitlements).filter(entitlement => !installed.has(entitlement.productRef.id));
    if (!wanted.length) return [];
    const keys = await store.keys();
    const outcomes: StoreInstallOutcome[] = [];
    for (const entitlement of wanted) {
      const { id: productId } = entitlement.productRef;
      try {
        await this.install(tenantId, store, token, keys, entitlement);
        outcomes.push({ productId, version: entitlement.version, state: "installed" });
      } catch (error) {
        const refused = error instanceof Refused ? error : null;
        if (!refused) this.logger.warn(`Installing ${productId} failed: ${String(error)}`);
        const reason = refused?.reason ?? "install-failed";
        await this.receipts.failed({
          productId,
          version: entitlement.version,
          entitlementId: entitlement.id,
          orderId: entitlement.orderId,
          reason,
          manifestDigest: refused?.digest,
        });
        outcomes.push({ productId, version: entitlement.version, state: "failed", failure: reason });
      }
    }
    return outcomes;
  }

  private async install(tenantId: string, store: StoreClient, token: string, keys: StoreKeys, wanted: Wanted): Promise<void> {
    const raw = await fetched(() => store.manifest(token, wanted.id, wanted.version));
    const parsed = signedManifestSchema.safeParse(raw);
    if (!parsed.success) throw new Refused("malformed");
    const manifest = parsed.data;
    if (manifest.product.productId !== wanted.productRef.id || manifest.product.version !== wanted.version) {
      throw new Refused("product-mismatch");
    }
    const verified = verifyManifest(manifest, keys);
    if (!verified.ok) throw new Refused(verified.reason);
    const digest = verified.digest;
    const unusable = checkItemFiles(manifest.files);
    if (unusable) throw new Refused(unusable, digest);

    const folder = await mkdtemp(join(tmpdir(), "theatron-store-"));
    try {
      // Every file lands in the private folder and is checked before any of it is used.
      for (const [index, file] of manifest.files.entries()) {
        const bytes = await fetched(() => store.file(token, file.url, Math.min(file.size, fileLimit(file.path)!)), digest);
        const checked = verifyFile(bytes, file);
        if (!checked.ok) throw new Refused(checked.reason, digest);
        const part = join(folder, `${index}.part`);
        await writeFile(part, bytes);
        await rename(part, join(folder, file.sha256));
      }
      const document = manifest.files.find(file => file.path === ITEM_DOCUMENT_PATH)!;
      const item = deliveredItem(await readFile(join(folder, document.sha256)), manifest.files);
      if (!item) throw new Refused("content-invalid", digest);

      const productId = wanted.productRef.id;
      const files = item.assets.map((asset) => ({
        hash: asset.sha256,
        contentType: asset.contentType,
        sizeBytes: asset.size,
        bytes: () => readFile(join(folder, asset.sha256)),
      }));
      await this.installer.stage("store-installs", files, (assets) =>
        this.receipts.withInstallLock(productId, async () => {
          // Another process installed it while this one downloaded: its receipt stands.
          if (await this.receipts.hasInstalled(productId)) return;
          const copy = await this.copy(item, assets, wanted);
          await this.receipts.installed({
            productId,
            version: wanted.version,
            entitlementId: wanted.id,
            orderId: wanted.orderId,
            manifestDigest: digest,
            contentDefinitionId: copy,
          });
        }),
      );
    } catch (error) {
      if (error instanceof Refused) throw error;
      // A file that answered past its size broke off: nothing of it is kept.
      throw error instanceof FileTooLarge ? new Refused("size-mismatch", digest) : error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** The official copy, pinned to the delivered item version (`OfficialCopyInstaller`). */
  private async copy({ item, body, coverage }: DeliveredItem, assets: OfficialItemCopy["assets"], wanted: Wanted): Promise<string> {
    let row;
    try {
      row = await this.installer.installPinned(
        {
          versionId: item.itemVersionId,
          slug: item.slug,
          body,
          assets,
          productVersionId: item.productVersionId,
          sourceRef: storeSourceRef(wanted.productRef.id),
        },
        () =>
          this.versions.pin({
            info: { platformItemVersionId: item.itemVersionId, platformItemSlug: item.slug, version: item.itemVersion, bedrockCoverage: coverage },
            body,
          }),
      );
    } catch (error) {
      // The kind's own validation refused what the store delivered.
      if ((error as { status?: number }).status === 400) throw new Refused("content-invalid");
      throw error;
    }
    // The same item version was pinned before with other content.
    if (!row) throw new Refused("content-invalid");
    return row.id;
  }
}

/**
 * The store's answers that end one attempt with a reason: a refusal of this delivery, or a store
 * that could not be reached mid-way. Anything else is the engine's own failure.
 */
async function fetched<T>(read: () => Promise<T>, digest?: string): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof FileTooLarge) throw new Refused("size-mismatch", digest);
    if (error instanceof StoreDeliveryRefusal) throw new Refused(error.code === "ENTITLEMENT_REFUNDED" ? "refunded" : "not-found", digest);
    if (error instanceof StoreReadFailure) throw new Refused("download-failed", digest);
    throw error;
  }
}

/** Per item product, the active entitlement with the newest version; ids that cannot travel are skipped. */
function toInstall(entitlements: readonly Entitlement[]): Wanted[] {
  const best = new Map<string, Wanted>();
  for (const entitlement of entitlements) {
    if (entitlement.state !== "active" || entitlement.productRef.type !== "item") continue;
    if (!entitlementIdSchema.safeParse(entitlement.id).success) continue;
    const current = best.get(entitlement.productRef.id);
    if (!current || entitlement.latestVersion > current.version) {
      best.set(entitlement.productRef.id, { ...entitlement, version: entitlement.latestVersion });
    }
  }
  return [...best.values()];
}

/** What Studio shows per product: the store's entitlements joined with the local receipts. */
export function libraryOf(owned: readonly Entitlement[], receipts: readonly StoreInstallReceipt[]): StoreOwnedProduct[] {
  const products = new Map<string, StoreOwnedProduct>();
  const entry = (productId: string) => {
    let product = products.get(productId);
    if (!product) {
      product = { productId, state: "available", installedVersion: null, latestVersion: null, refunded: true };
      products.set(productId, product);
    }
    return product;
  };
  for (const entitlement of owned) {
    if (entitlement.productRef.type !== "item") continue;
    const product = entry(entitlement.productRef.id);
    product.latestVersion = Math.max(product.latestVersion ?? 0, entitlement.latestVersion);
    if (entitlement.bundleRef && !product.bundleIds?.includes(entitlement.bundleRef.id)) {
      product.bundleIds = [...(product.bundleIds ?? []), entitlement.bundleRef.id];
    }
    if (entitlement.state === "active") product.refunded = false;
  }
  for (const row of receipts) {
    if (row.state !== "installed") continue;
    const product = entry(row.productId);
    if (!owned.some(entitlement => entitlement.productRef.id === row.productId)) product.refunded = false;
    if ((product.installedVersion ?? 0) < row.version) {
      Object.assign(product, { state: "installed", installedVersion: row.version, at: row.at.toISOString() });
    }
  }
  for (const row of receipts) {
    const product = products.get(row.productId);
    if (row.state !== "failed" || !product || product.state === "installed" || product.refunded) continue;
    if (row.version === product.latestVersion) Object.assign(product, { state: "failed", failure: row.reason, at: row.at.toISOString() });
  }
  // A refunded product that is not installed is not the workspace's any more.
  return [...products.values()].filter(product => product.state === "installed" || !product.refunded);
}
