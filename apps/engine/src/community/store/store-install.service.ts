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
  StoreLibraryLink,
} from "@apeyron-engineering/store-contract";
import { ITEM_DOCUMENT_PATH, signedManifestSchema } from "@apeyron-engineering/store-contract/schemas";
import { verifyFile, verifyManifest } from "@apeyron-engineering/store-contract/verify";
import type { EntityManager } from "typeorm";
import {
  CopyEditedMeanwhile,
  type OfficialItemCopy,
} from "../../AUTHORING_MODULE/services/item-product-copy.service.ts";
import { OfficialCopyInstaller } from "../../AUTHORING_MODULE/services/official-copy-installer.ts";
import { FileTooLarge } from "../../STORE_MODULE/http-store-client.ts";
import { StoreReadFailure } from "../../STORE_MODULE/http-store-source.ts";
import { StoreClient, StoreDeliveryRefusal, StoreLinkRefusal } from "../../STORE_MODULE/ports/store-client.ts";
import { checkItemFiles, deliveredItem, fileLimit, type DeliveredItem } from "./store-item.ts";
import { StoreInstallRepository } from "./store-install.repository.ts";
import { StoreItemVersionRepository } from "./store-item-version.repository.ts";
import { isRefunded, isWithdrawalPending, libraryOf, refundsOf, toInstall, type Wanted } from "./store-library.ts";
import { StoreLinkService } from "./store-link.service.ts";

/** Whether an attempt makes the copy, or moves the copy already installed to a newer version. */
type Operation = "install" | "update";

/** An attempt that installs nothing, for `reason`. */
class Refused extends Error {
  constructor(
    readonly reason: StoreInstallFailure,
    readonly digest?: string,
  ) {
    super(reason);
  }
}

function notLinked() {
  return new ConflictException({
    code: "STORE_NOT_LINKED",
    message: "Connect this workspace to its store to install what it bought.",
  });
}

function notOwned() {
  return new ConflictException({
    code: "STORE_PRODUCT_NOT_OWNED",
    message: "The store doesn't list this product for this workspace.",
  });
}

function refundedProduct() {
  return new ConflictException({
    code: "STORE_PRODUCT_REFUNDED",
    message: "This purchase was refunded: it is not installed or updated again.",
  });
}

function withdrawalPending() {
  return new ConflictException({
    code: "STORE_PRODUCT_WITHDRAWAL_PENDING",
    message:
      "A withdrawal from this purchase is pending at the store: nothing is installed or updated until it is settled.",
  });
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
 * working with the store unreachable or the workspace disconnected; installing again needs the link.
 *
 * Updates are an administrator's choice, one product at a time (`update`): the newer version goes
 * through the same checks and moves the copy in place, and a version that fails them leaves the
 * installed one as it was. Each install or update commits whole: its pin, its copy and its receipt
 * are written in one transaction, which holds no object-storage call (the copy's objects are
 * copied just before it; an install that then finds nothing to do leaves them, addressed by hash).
 *
 * Every read of the store's list records what it says about refunds (`store_refunds`, by
 * `isRefunded`), the library's read included: a refunded product is never installed or updated
 * again, and nothing of it is rebuilt from what the engine keeps (its pinned versions, its copied
 * files); a copy already installed stays and keeps working. A product bought again stands again.
 * A withdrawal the store reports pending (`isWithdrawalPending`) is not a refund and is not
 * recorded as one, but nothing of that product is installed or updated until the store settles it.
 */
@Injectable()
export class StoreInstallService {
  private readonly logger = new Logger(StoreInstallService.name);
  /**
   * One run per workspace (and per product, for an update) at a time in this process: a second
   * request gets the running one's answer. Across processes, each product's install holds the
   * database's lock (`StoreInstallRepository.withInstallLock`), so a concurrent run elsewhere
   * downloads again but never installs twice.
   */
  private readonly running = new Map<string, Promise<StoreInstallOutcome[]>>();

  constructor(
    private readonly links: StoreLinkService,
    private readonly receipts: StoreInstallRepository,
    private readonly versions: StoreItemVersionRepository,
    private readonly installer: OfficialCopyInstaller,
    @Optional() @Inject(StoreClient) private readonly store: StoreClient | null,
  ) {}

  /**
   * What the workspace owns and what of it is installed; the refunds the store lists are recorded
   * as it is read. With the store unreachable, the link refused or the workspace disconnected, the
   * local record answers: what is installed, and the refunds the store reported before.
   */
  async library(tenantId: string): Promise<StoreLibrary> {
    const receipts = await this.receipts.receipts();
    const token = this.store ? await this.links.credential(tenantId) : null;
    let link: StoreLibraryLink = token ? "linked" : await this.unlinked(tenantId);
    let owned: Entitlement[] | null = null;
    if (this.store && token) {
      try {
        owned = (await this.store.entitlements(token)).entitlements;
        await this.noteRefunds(owned);
      } catch (error) {
        // The store's own answers (unreachable, a refused credential): the local record still answers.
        if (!(error instanceof HttpException)) throw error;
        if (error instanceof StoreLinkRefusal) link = "refused";
        this.logger.warn(`The store could not list what workspace ${tenantId} owns: ${String(error)}`);
      }
    }
    return { reachable: owned !== null, link, products: libraryOf(owned, receipts, await this.receipts.refunded()) };
  }

  /** Installs every item the workspace owns and has not installed. Needs the link. */
  sync(tenantId: string): Promise<StoreInstallOutcome[]> {
    return this.once(tenantId, () => this.syncOnce(tenantId));
  }

  /**
   * Brings one product to the newest version the store offers the workspace, through the same
   * checks as an install; installs it when it is not installed. Nothing when it is up to date.
   * Refused when the store does not list it for the workspace, or every purchase of it was
   * refunded. Needs the link.
   */
  update(tenantId: string, productId: string): Promise<StoreInstallOutcome[]> {
    return this.once(`${tenantId}:${productId}`, () => this.updateOnce(tenantId, productId));
  }

  private once(key: string, run: () => Promise<StoreInstallOutcome[]>): Promise<StoreInstallOutcome[]> {
    const running = this.running.get(key);
    if (running) return running;
    const work = run().finally(() => this.running.delete(key));
    this.running.set(key, work);
    return work;
  }

  private async syncOnce(tenantId: string): Promise<StoreInstallOutcome[]> {
    const { store, token, entitlements } = await this.entitled(tenantId);
    const installed = new Set(
      (await this.receipts.receipts()).filter((row) => row.state === "installed").map((row) => row.productId),
    );
    const wanted = toInstall(entitlements).filter((entitlement) => !installed.has(entitlement.productRef.id));
    if (!wanted.length) return [];
    const keys = await store.keys();
    const outcomes: StoreInstallOutcome[] = [];
    for (const entitlement of wanted) outcomes.push(await this.attempt(store, token, keys, entitlement));
    return outcomes;
  }

  private async updateOnce(tenantId: string, productId: string): Promise<StoreInstallOutcome[]> {
    const { store, token, entitlements } = await this.entitled(tenantId);
    if (isRefunded(entitlements, productId)) throw refundedProduct();
    if (isWithdrawalPending(entitlements, productId)) throw withdrawalPending();
    const wanted = toInstall(entitlements).find((entitlement) => entitlement.productRef.id === productId);
    if (!wanted) throw notOwned();
    const installed = await this.receipts.installedVersion(productId);
    if (installed !== null && installed >= wanted.version) return [];
    return [await this.attempt(store, token, await store.keys(), wanted)];
  }

  /** The store's list of what the workspace owns, its refunds recorded. Needs the link. */
  private async entitled(
    tenantId: string,
  ): Promise<{ store: StoreClient; token: string; entitlements: Entitlement[] }> {
    const { store, token } = await this.linked(tenantId);
    const { entitlements } = await store.entitlements(token);
    await this.noteRefunds(entitlements);
    return { store, token, entitlements };
  }

  /** The store and the workspace's credential; refused when either is missing. */
  private async linked(tenantId: string): Promise<{ store: StoreClient; token: string }> {
    if (!this.store)
      throw new ConflictException({ code: "STORE_OFF", message: "This engine has no store to install from." });
    const token = await this.links.credential(tenantId);
    if (!token) throw notLinked();
    return { store: this.store, token };
  }

  /** How an unreadable credential reads: a link that needs connecting again, else no link. */
  private async unlinked(tenantId: string): Promise<StoreLibraryLink> {
    return (await this.links.view(tenantId)).state === "linked" ? "refused" : "unlinked";
  }

  /** Records which products the store now says are refunded, and which stand again. */
  private noteRefunds(entitlements: readonly Entitlement[]): Promise<void> {
    const { refunded, standing } = refundsOf(entitlements);
    return this.receipts.noteRefunds(refunded, standing);
  }

  /**
   * One version installed, or its failure recorded. A delivery the store refuses as refunded is
   * recorded as this attempt's failure only: whether the product is refunded is the list's to say,
   * on its next read.
   */
  private async attempt(
    store: StoreClient,
    token: string,
    keys: StoreKeys,
    wanted: Wanted,
  ): Promise<StoreInstallOutcome> {
    const { id: productId } = wanted.productRef;
    try {
      await this.install(store, token, keys, wanted);
      return { productId, version: wanted.version, state: "installed" };
    } catch (error) {
      const refused = error instanceof Refused ? error : null;
      if (!refused) this.logger.warn(`Installing ${productId} failed: ${String(error)}`);
      const reason = refused?.reason ?? "install-failed";
      await this.receipts.failed({
        productId,
        version: wanted.version,
        entitlementId: wanted.id,
        orderId: wanted.orderId,
        reason,
        manifestDigest: refused?.digest,
      });
      return { productId, version: wanted.version, state: "failed", failure: reason };
    }
  }

  private async install(store: StoreClient, token: string, keys: StoreKeys, wanted: Wanted): Promise<void> {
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
        const bytes = await fetched(
          () => store.file(token, file.url, Math.min(file.size, fileLimit(file.path)!)),
          digest,
        );
        const checked = verifyFile(bytes, file);
        if (!checked.ok) throw new Refused(checked.reason, digest);
        const part = join(folder, `${index}.part`);
        await writeFile(part, bytes);
        await rename(part, join(folder, file.sha256));
      }
      const document = manifest.files.find((file) => file.path === ITEM_DOCUMENT_PATH)!;
      const item = deliveredItem(await readFile(join(folder, document.sha256)), manifest.files);
      if (!item) throw new Refused("content-invalid", digest);

      const productId = wanted.productRef.id;
      const files = item.assets.map((asset) => ({
        hash: asset.sha256,
        contentType: asset.contentType,
        sizeBytes: asset.size,
        bytes: () => readFile(join(folder, asset.sha256)),
      }));
      await this.installer.stage("store-installs", files, async (assets) => {
        // Object storage stays out of the transaction: the objects are copied first, the records in it.
        await this.installer.copyAssets(assets);
        await this.receipts.withInstallLock(productId, async (manager) => {
          // Another process installed this version (or a newer one) while this one downloaded: its receipt stands.
          const installed = await this.receipts.installedVersion(productId, manager);
          if (installed !== null && installed >= wanted.version) return;
          const copy = await this.copy(item, assets, wanted, installed === null ? "install" : "update", manager);
          await this.receipts.installed(
            {
              productId,
              version: wanted.version,
              entitlementId: wanted.id,
              orderId: wanted.orderId,
              manifestDigest: digest,
              contentDefinitionId: copy,
            },
            manager,
          );
        });
      });
    } catch (error) {
      if (error instanceof Refused) throw error;
      // A file that answered past its size broke off: nothing of it is kept.
      throw error instanceof FileTooLarge ? new Refused("size-mismatch", digest) : error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /**
   * The official copy, pinned to the delivered item version (`OfficialCopyInstaller`): made, or,
   * for an update, moved in place from the version it was pinned to. Pin and copy are written on
   * `manager`, the install's transaction.
   */
  private async copy(
    { item, body, coverage }: DeliveredItem,
    assets: OfficialItemCopy["assets"],
    wanted: Wanted,
    operation: Operation,
    manager: EntityManager,
  ): Promise<string> {
    const copy: OfficialItemCopy = {
      versionId: item.itemVersionId,
      slug: item.slug,
      body,
      assets,
      productVersionId: item.productVersionId,
      sourceRef: storeSourceRef(wanted.productRef.id),
    };
    const pin = () =>
      this.versions.pin(
        {
          info: {
            platformItemVersionId: item.itemVersionId,
            platformItemSlug: item.slug,
            version: item.itemVersion,
            bedrockCoverage: coverage,
          },
          body,
        },
        manager,
      );
    let row;
    try {
      row =
        operation === "update"
          ? await this.installer.upgradePinned(
              copy,
              (versionId) => this.versions.pinnedVersion(versionId, manager),
              pin,
              { manager, assetsCopied: true },
            )
          : await this.installer.installPinned(copy, pin, { manager, assetsCopied: true });
    } catch (error) {
      // Someone kept saving the copy while it updated: their edits stand, the update waits.
      if (error instanceof CopyEditedMeanwhile) throw new Refused("copy-edited");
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
    if (error instanceof StoreDeliveryRefusal)
      throw new Refused(error.code === "ENTITLEMENT_REFUNDED" ? "refunded" : "not-found", digest);
    if (error instanceof StoreReadFailure) throw new Refused("download-failed", digest);
    throw error;
  }
}
