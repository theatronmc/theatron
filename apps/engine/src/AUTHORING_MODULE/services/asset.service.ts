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
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { AssetRepository } from "../database/repositories/asset.repository.ts";
import type { Asset } from "../database/entities/asset.entity.ts";
import { tenantAssetKey } from "../domain/asset-storage.ts";
import { isPng } from "../../shared/image-formats.ts";
import { ENGLISH_UPLOAD_MESSAGES, assertObjectStorageConfigured, declaredType, readFilePart } from "../../shared/multipart.ts";

/**
 * Turns an uploaded authoring file into a content-addressed {@link Asset}.
 *
 * ## Content addressing, not a filename
 *
 * The bytes are hashed with SHA-256 and stored under `tenants/<tenantId>/assets/<hash>`. The
 * hash is the identity — a definition references an asset by hash, and a package carries
 * that hash, so the same authored world can be served from any bucket. The uploaded filename
 * is kept only as a label; it never touches the key, so it cannot traverse the namespace.
 *
 * ## Dedup is per tenant, and is a no-op re-upload
 *
 * If this tenant already holds these exact bytes, the existing row is returned and nothing is
 * written. Dedup is scoped to the tenant on purpose: a global "we already have this" would
 * tell one tenant that another holds a particular file (see the unique index in the
 * migration). The S3 key is tenant-prefixed for the same reason.
 *
 * ## The multipart body
 *
 * Read by the engine's shared reader (`shared/multipart.ts`); the authoring module owns the
 * stricter validation for the formats it recognizes.
 */

/** Shared ceiling for authoring binaries; individual consumers may impose stricter limits. */
export const MAX_ASSET_BYTES = 32 * 1024 * 1024;
const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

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
    const limit = asset.contentType === "image/png"
      ? ITEM_PRESENTATION_LIMITS.textureBytes
      : asset.contentType === "application/json" ? ITEM_PRESENTATION_LIMITS.modelBytes : 0;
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
      throw new PayloadTooLargeException(
        `The file exceeds the ${MAX_ASSET_BYTES}-byte limit.`,
      );
    }

    const declaredContentType = declaredType(file) || "application/octet-stream";
    const hasPngSignature = isPng(bytes);
    const hasZipSignature = ZIP_SIGNATURES.some((signature) =>
      signature.every((byte, index) => bytes[index] === byte),
    );
    if (declaredContentType === "image/png" && !hasPngSignature) {
      throw new BadRequestException("The file does not contain a valid PNG texture.");
    }
    if (
      ["application/zip", "application/x-zip-compressed"].includes(
        declaredContentType,
      ) &&
      !hasZipSignature
    ) {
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
    const contentType = hasPngSignature
      ? "image/png"
      : hasZipSignature
        ? "application/zip"
        : declaredContentType;
    const safeName = this.safeFilename(file.name);
    const filename =
      hasZipSignature && !safeName.toLowerCase().endsWith(".zip")
        ? `${safeName}.zip`
        : safeName;
    const hash = createHash("sha256").update(bytes).digest("hex");

    // Dedup within the tenant: the same bytes twice is one asset. The repository is
    // tenant-scoped, so this cannot see another tenant's row even on a hash collision.
    const existing = await this.assets.findByHash(hash);
    if (existing) {
      if (
        existing.contentType !== contentType ||
        existing.filename !== filename
      ) {
        await this.assets.updateMetadata(hash, { contentType, filename });
        existing.contentType = contentType;
        existing.filename = filename;
      }
      return this.toSummary(existing);
    }

    const tenantId = this.tenants.requireTenantId();
    const key = tenantAssetKey(tenantId, hash);
    // Source assets remain private; previews pass through the tenant-authorized read endpoint.
    await this.s3.upload({ buffer: Buffer.from(bytes), contentType }, key);

    const saved = await this.assets.save({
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

  /** A label only — strip any path so a crafted filename cannot look like a key. */
  private safeFilename(name: string | undefined): string {
    const base = (name ?? "asset").split(/[\\/]/).pop() ?? "asset";
    return base.slice(0, 255) || "asset";
  }
}
