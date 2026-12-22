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
import { CopyEditedMeanwhile, OfficialCopyInstaller, type OfficialItemCopy } from "engine/modules/authoring";
import {
  FileTooLarge,
  StoreClient,
  StoreDeliveryRefusal,
  StoreLinkRefusal,
  StoreReadFailure,
} from "engine/modules/store";
import { checkItemFiles, deliveredItem, fileLimit, type DeliveredItem } from "./store-item.ts";
import { StoreInstallRepository } from "./store-install.repository.ts";
import { StoreItemVersionRepository } from "./store-item-version.repository.ts";
import { isRefunded, isWithdrawalPending, libraryOf, refundsOf, toInstall, type Wanted } from "./store-library.ts";
import { StoreLinkService } from "./store-link.service.ts";

type Operation = "install" | "update";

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

export const storeSourceRef = (productId: string) => `store-item:${productId}`;

@Injectable()
export class StoreInstallService {
  private readonly logger = new Logger(StoreInstallService.name);
  private readonly running = new Map<string, Promise<StoreInstallOutcome[]>>();

  constructor(
    private readonly links: StoreLinkService,
    private readonly receipts: StoreInstallRepository,
    private readonly versions: StoreItemVersionRepository,
    private readonly installer: OfficialCopyInstaller,
    @Optional() @Inject(StoreClient) private readonly store: StoreClient | null,
  ) {}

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
        if (!(error instanceof HttpException)) throw error;
        if (error instanceof StoreLinkRefusal) link = "refused";
        this.logger.warn(`The store could not list what workspace ${tenantId} owns: ${String(error)}`);
      }
    }
    return { reachable: owned !== null, link, products: libraryOf(owned, receipts, await this.receipts.refunded()) };
  }

  sync(tenantId: string): Promise<StoreInstallOutcome[]> {
    return this.once(tenantId, () => this.syncOnce(tenantId));
  }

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

  private async entitled(
    tenantId: string,
  ): Promise<{ store: StoreClient; token: string; entitlements: Entitlement[] }> {
    const { store, token } = await this.linked(tenantId);
    const { entitlements } = await store.entitlements(token);
    await this.noteRefunds(entitlements);
    return { store, token, entitlements };
  }

  private async linked(tenantId: string): Promise<{ store: StoreClient; token: string }> {
    if (!this.store)
      throw new ConflictException({ code: "STORE_OFF", message: "This engine has no store to install from." });
    const token = await this.links.credential(tenantId);
    if (!token) throw notLinked();
    return { store: this.store, token };
  }

  private async unlinked(tenantId: string): Promise<StoreLibraryLink> {
    return (await this.links.view(tenantId)).state === "linked" ? "refused" : "unlinked";
  }

  private noteRefunds(entitlements: readonly Entitlement[]): Promise<void> {
    const { refunded, standing } = refundsOf(entitlements);
    return this.receipts.noteRefunds(refunded, standing);
  }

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
      for (const [index, file] of manifest.files.entries()) {
        const limit = fileLimit(file.path);
        if (limit === null) throw new Refused("content-invalid", digest);
        const bytes = await fetched(() => store.file(token, file.url, Math.min(file.size, limit)), digest);
        const checked = verifyFile(bytes, file);
        if (!checked.ok) throw new Refused(checked.reason, digest);
        const part = join(folder, `${index}.part`);
        await writeFile(part, bytes);
        await rename(part, join(folder, file.sha256));
      }
      const document = manifest.files.find((file) => file.path === ITEM_DOCUMENT_PATH);
      if (!document) throw new Refused("content-invalid", digest);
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
        await this.installer.copyAssets(assets);
        await this.receipts.withInstallLock(productId, async (manager) => {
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
      throw error instanceof FileTooLarge ? new Refused("size-mismatch", digest) : error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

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
      if (error instanceof CopyEditedMeanwhile) throw new Refused("copy-edited");
      if ((error as { status?: number }).status === 400) throw new Refused("content-invalid");
      throw error;
    }
    if (!row) throw new Refused("content-invalid");
    return row.id;
  }
}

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
