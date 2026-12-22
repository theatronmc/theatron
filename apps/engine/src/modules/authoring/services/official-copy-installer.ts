import { randomUUID } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { S3Service } from "engine/modules/s3";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import type { OfficialItemVersion } from "engine/modules/authoring/ports/official-copy-source.ts";
import { ItemProductCopyService, type CopyOptions, type OfficialItemCopy } from "./item-product-copy.service.ts";

export interface DeliveredAsset {
  hash: string;
  contentType: string;
  sizeBytes: number;
  bytes: () => Promise<Uint8Array>;
}

@Injectable()
export class OfficialCopyInstaller {
  private readonly logger = new Logger(OfficialCopyInstaller.name);

  constructor(
    private readonly storage: S3Service,
    private readonly copies: ItemProductCopyService,
  ) {}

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

  copyAssets(assets: OfficialItemCopy["assets"]): Promise<void> {
    return this.copies.copyAssetObjects(assets);
  }

  async installPinned(
    copy: OfficialItemCopy,
    pin: () => Promise<unknown>,
    options?: CopyOptions,
  ): Promise<ContentDefinition | null> {
    if (!(await pin())) return null;
    return this.copies.install(copy, options);
  }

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
