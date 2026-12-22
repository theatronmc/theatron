import { BadRequestException, Injectable, PayloadTooLargeException } from "@nestjs/common";
import type { Request } from "express";
import { createHash } from "node:crypto";
import { S3Service } from "engine/modules/s3";
import { TenantContextService } from "engine/modules/tenancy";
import { IMAGE_FORMATS } from "engine/shared/image-formats.ts";
import {
  ENGLISH_UPLOAD_MESSAGES,
  assertObjectStorageConfigured,
  declaredType,
  readFilePart,
} from "engine/shared/multipart.ts";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

interface AcceptedType {
  category: "images" | "models";
  extension: string;
  sniff(bytes: Uint8Array): boolean;
}

function isJson(bytes: Uint8Array): boolean {
  try {
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return true;
  } catch {
    return false;
  }
}

const ACCEPTED: Record<string, AcceptedType> = {
  ...Object.fromEntries(
    Object.entries(IMAGE_FORMATS).map(([type, format]) => [type, { category: "images" as const, ...format }]),
  ),
  "application/json": { category: "models", extension: "json", sniff: isJson },
};

export const ACCEPTED_CONTENT_TYPES = Object.keys(ACCEPTED);

export interface UploadedAsset {
  url: string;
  key: string;
  sha256: string;
  contentType: string;
  size: number;
}

@Injectable()
export class AssetUploadService {
  constructor(
    private readonly s3: S3Service,
    private readonly tenants: TenantContextService,
  ) {}

  async uploadFromRequest(req: Request): Promise<UploadedAsset> {
    assertObjectStorageConfigured(ENGLISH_UPLOAD_MESSAGES);

    const file = await readFilePart(req, MAX_UPLOAD_BYTES, ENGLISH_UPLOAD_MESSAGES);
    const declared = declaredType(file);
    const accepted = ACCEPTED[declared];
    if (!accepted) {
      throw new BadRequestException(
        `Unsupported content type "${declared || "(none)"}". Allowed: ${ACCEPTED_CONTENT_TYPES.join(", ")}.`,
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0) throw new BadRequestException("Uploaded file is empty.");
    if (bytes.length > MAX_UPLOAD_BYTES) {
      throw new PayloadTooLargeException(`File exceeds the ${MAX_UPLOAD_BYTES}-byte upload limit.`);
    }
    if (!accepted.sniff(bytes)) {
      throw new BadRequestException(`File contents are not a valid ${declared} payload.`);
    }

    const tenantId = this.tenants.requireTenantId();
    const key = `tenants/${tenantId}/${accepted.category}/${crypto.randomUUID()}.${accepted.extension}`;

    const url = await this.s3.upload(
      { buffer: Buffer.from(bytes), contentType: declared },
      key,
      accepted.category === "images" ? { contentDisposition: "inline" } : {},
    );
    return {
      url,
      key,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      contentType: declared,
      size: bytes.length,
    };
  }
}
