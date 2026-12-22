import { randomUUID } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { S3Service } from "engine/modules/s3";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import type { OfficialItemVersion } from "engine/modules/authoring/ports/official-copy-source.ts";
import { ItemProductCopyService, type CopyOptions, type OfficialItemCopy } from "./item-product-copy.service.ts";

/** One delivered file an official copy binds: its digest and type, and how to read its bytes. */
export interface DeliveredAsset {
  hash: string;
  contentType: string;
  sizeBytes: number;
  bytes: () => Promise<Uint8Array>;
}

/**
 * How an official item copy is installed from delivered files, wherever they came from: the files
 * are staged in object storage under a private prefix, the item version is pinned, and the copy is
 * made from the staged files. The staged objects are removed afterwards whatever happened.
 */
@Injectable()
export class OfficialCopyInstaller {
  private readonly logger = new Logger(OfficialCopyInstaller.name);

  constructor(
    private readonly storage: S3Service,
    private readonly copies: ItemProductCopyService,
  ) {}

  /**
   * Stages each file under `<area>/<random>/<hash>`, one at a time, and hands `work` the copy's
   * assets. A file is listed for removal before it is uploaded, so a broken upload is cleaned too.
   */
  async stage<T>(
    area: string,
    files: readonly DeliveredAsset[],
    work: (assets: OfficialItemCopy["assets"]) => Promise<T>,
  ): Promise<T> {
    const assets: Array<OfficialItemCopy["assets"][number]> = [];
    const prefix = `${area}/${randomUUID()}/`;
    try {
      for (const file of files) {
        const buffer = Buffer.from(await file.bytes());
        const { hash, contentType, sizeBytes } = file;
        const sourceKey = prefix + hash;
        assets.push({
          hash,
          sourceKey,
          filename: hash + (contentType === "image/png" ? ".png" : ".json"),
          contentType,
          sizeBytes,
        });
        await this.storage.uploadDependency({ buffer, contentType }, sourceKey);
      }
      return await work(assets);
    } finally {
      try {
        if (assets.length) await this.storage.deleteMany(assets.map((asset) => asset.sourceKey));
      } catch {
        this.logger.warn(`Staged ${area} files could not be removed. Check the bucket expiry policy.`);
      }
    }
  }

  /**
   * Copies the staged assets' objects into the workspace's storage ahead of a transaction, so the
   * transaction holds no object-storage call (then install with `assetsCopied`).
   */
  copyAssets(assets: OfficialItemCopy["assets"]): Promise<void> {
    return this.copies.copyAssetObjects(assets);
  }

  /**
   * Pins the copy's item version, then makes the copy: pinned first, so the copy carries its lock
   * and badge from the moment it exists. Null, and no copy, when `pin` refuses the version. With a
   * `manager` in `options`, the copy is made inside its transaction (`pin` is the caller's, on the same one).
   */
  async installPinned(
    copy: OfficialItemCopy,
    pin: () => Promise<unknown>,
    options?: CopyOptions,
  ): Promise<ContentDefinition | null> {
    if (!(await pin())) return null;
    return this.copies.install(copy, options);
  }

  /**
   * The same for a copy that already exists on an older version of the same item (`pinned` reads
   * that version): pinned first, then the copy moves to the new version in place
   * (`ItemProductCopyService.upgrade`). Null, and the copy unchanged, when `pin` refuses the version.
   */
  async upgradePinned(
    copy: OfficialItemCopy,
    pinned: (versionId: string) => Promise<OfficialItemVersion | null>,
    pin: () => Promise<unknown>,
    options?: CopyOptions,
  ): Promise<ContentDefinition | null> {
    if (!(await pin())) return null;
    return this.copies.upgrade(copy, pinned, options);
  }
}
