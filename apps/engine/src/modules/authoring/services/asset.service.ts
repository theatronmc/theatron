import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Request } from "express";
import sharp from "sharp";
import { ITEM_PRESENTATION_LIMITS } from "@apeyron-engineering/shared-types";
import type { AssetSummary } from "@apeyron-engineering/shared-types";
import { S3Service } from "engine/modules/s3";
import { TenantContextService } from "engine/modules/tenancy";
import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";
import type { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";
import { tenantAssetKey } from "engine/modules/authoring/domain/asset-storage.ts";
import { isPng } from "engine/shared/image-formats.ts";
import {
  ENGLISH_UPLOAD_MESSAGES,
  assertObjectStorageConfigured,
  declaredType,
  readFilePart,
} from "engine/shared/multipart.ts";

export const MAX_ASSET_BYTES = 32 * 1024 * 1024;
const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

function previewLimit(contentType: string): number {
  if (contentType === "image/png") return ITEM_PRESENTATION_LIMITS.textureBytes;
  return contentType === "application/json" ? ITEM_PRESENTATION_LIMITS.modelBytes : 0;
}

@Injectable()
export class AssetService {
  constructor(
    private readonly s3: S3Service,
    private readonly tenants: TenantContextService,
    private readonly assets: AssetRepository,
  ) {}

  async list(): Promise<AssetSummary[]> {
    const rows = await this.assets.findAll();
    return rows.map((a) => this.toSummary(a));
  }

  async readPreview(hash: string): Promise<{ buffer: Buffer; contentType: string }> {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new BadRequestException("Invalid asset hash.");
    const asset = await this.assets.findByHash(hash);
    if (!asset) throw new NotFoundException("Asset not found.");
    const limit = previewLimit(asset.contentType);
    if (!limit || Number(asset.sizeBytes) > limit) {
      throw new BadRequestException("Preview is only available for PNG and JSON within the Item limits.");
    }
    const { buffer } = await this.s3.download(asset.storageKey, { maxBytes: limit });
    if (buffer.length !== Number(asset.sizeBytes) || createHash("sha256").update(buffer).digest("hex") !== hash) {
      throw new ServiceUnavailableException("Asset integrity could not be verified.");
    }
    return { buffer, contentType: asset.contentType };
  }

  async uploadFromRequest(req: Request): Promise<AssetSummary> {
    assertObjectStorageConfigured(ENGLISH_UPLOAD_MESSAGES);

    const file = await readFilePart(req, MAX_ASSET_BYTES, ENGLISH_UPLOAD_MESSAGES);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0) throw new BadRequestException("The file is empty.");
    if (bytes.length > MAX_ASSET_BYTES) {
      throw new PayloadTooLargeException(`The file exceeds the ${MAX_ASSET_BYTES}-byte limit.`);
    }

    const declaredContentType = declaredType(file) || "application/octet-stream";
    const hasPngSignature = isPng(bytes);
    const hasZipSignature = ZIP_SIGNATURES.some((signature) => signature.every((byte, index) => bytes[index] === byte));
    if (declaredContentType === "image/png" && !hasPngSignature) {
      throw new BadRequestException("The file does not contain a valid PNG texture.");
    }
    if (["application/zip", "application/x-zip-compressed"].includes(declaredContentType) && !hasZipSignature) {
      throw new BadRequestException("The file does not contain a valid ZIP archive.");
    }
    if (hasPngSignature) {
      try {
        const { info } = await sharp(bytes, {
          failOn: "error",
          limitInputPixels: ITEM_PRESENTATION_LIMITS.texturePixels,
        })
          .png()
          .toBuffer({ resolveWithObject: true });
        if (!info.width || !info.height) {
          throw new Error("missing PNG dimensions");
        }
      } catch {
        throw new BadRequestException("The file does not contain a valid PNG texture.");
      }
    }
    let contentType = declaredContentType;
    if (hasPngSignature) contentType = "image/png";
    else if (hasZipSignature) contentType = "application/zip";
    const safeName = this.safeFilename(file.name);
    const filename = hasZipSignature && !safeName.toLowerCase().endsWith(".zip") ? `${safeName}.zip` : safeName;
    const hash = createHash("sha256").update(bytes).digest("hex");

    const existing = await this.assets.findByHash(hash);
    if (existing) {
      if (existing.contentType !== contentType || existing.filename !== filename) {
        await this.assets.updateMetadata(hash, { contentType, filename });
        existing.contentType = contentType;
        existing.filename = filename;
      }
      return this.toSummary(existing);
    }

    const tenantId = this.tenants.requireTenantId();
    const key = tenantAssetKey(tenantId, hash);
    await this.s3.upload({ buffer: Buffer.from(bytes), contentType }, key);

    const saved = await this.assets.record({
      hash,
      filename,
      contentType,
      sizeBytes: String(bytes.length),
      storageKey: key,
    });
    return this.toSummary(saved);
  }

  private toSummary(a: Asset): AssetSummary {
    return {
      hash: a.hash,
      filename: a.filename,
      contentType: a.contentType,
      sizeBytes: Number(a.sizeBytes),
      createdAt: a.createdAt.toISOString(),
    };
  }

  private safeFilename(name: string | undefined): string {
    const base = (name ?? "asset").split(/[\\/]/).pop() ?? "asset";
    return base.slice(0, 255) || "asset";
  }
}
