import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from "@nestjs/common";
import type { Request } from "express";
import { createHash } from "node:crypto";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { IMAGE_FORMATS } from "../../shared/image-formats.ts";
import {
  ENGLISH_UPLOAD_MESSAGES,
  assertObjectStorageConfigured,
  declaredType,
  readFilePart,
} from "../../shared/multipart.ts";

/**
 * The one place an authoring asset (an item texture, a JSON model, a coin symbol) becomes
 * an S3 object.
 *
 * ## Why it lives in CORE and not on one surface
 *
 * It shipped in `MINECRAFT_MODULE` as `WorldAssetUploadService`, because the only uploader
 * was the player-facing world UI. Nothing in it is Minecraft-specific: it reads the tenant
 * from the request frame and writes to S3, both of which are true of any authenticated
 * caller. When the dashboard gained the same authoring screens (ADR-0024) the choice was to
 * duplicate it or to move it to the module both surfaces already depend on — `MINECRAFT`
 * may import `CORE`, never the reverse. Duplicating an upload validator is how two
 * allowlists drift apart, and the one that drifts is the one nobody is looking at.
 *
 * Two controllers now call it, one per credential:
 * `POST api/tenants/uploads` (Identity `access_token`) and `POST api/world/uploads`
 * (`minecraft_session`). Same bytes, same allowlist, same key namespace.
 *
 * ## The multipart body
 *
 * Read by the engine's shared reader (`shared/multipart.ts`), which explains why it is parsed by
 * hand rather than through `multer`.
 *
 * ## What is trusted
 *
 * Nothing the client says about the file. The part's `Content-Type` is only a first
 * filter; the bytes are then SNIFFED (magic number for the image formats, a successful
 * `JSON.parse` for models) and the stored extension and key are derived from what the
 * sniff found, never from the uploaded filename. A filename is attacker-controlled and is
 * not used at all — it cannot traverse the key namespace because it never reaches it.
 *
 * ## The key namespace
 *
 * `tenants/<tenantId>/<images|models>/<uuid>.<ext>`, with `tenantId` taken from the
 * request's tenant frame (`requireTenantId()`) and NEVER from the request body. Without
 * that prefix one tenant could name a key inside another's space and overwrite its
 * objects — the storage-layer version of the cross-tenant bug the isolation fence exists
 * to prevent.
 *
 * This is also what makes the second caller safe to add: the frame is opened by
 * `TenantMiddleware` for `api/tenants/*` and by `MinecraftTenantMiddleware` for
 * `api/world/*`, so neither controller chooses the prefix and neither can be talked into
 * another tenant's.
 */

/** Hard ceiling on a single upload. Textures are 64×64 PNGs; models are small JSON. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

interface AcceptedType {
  /** Folder segment in the key — server-chosen, one per kind of asset. */
  category: "images" | "models";
  extension: string;
  /** Returns true when the bytes really are this format. */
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

/** The allowlist: the shared web image formats, and JSON models. Anything else is refused with 400. */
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
      throw new PayloadTooLargeException(
        `File exceeds the ${MAX_UPLOAD_BYTES}-byte upload limit.`,
      );
    }
    if (!accepted.sniff(bytes)) {
      throw new BadRequestException(
        `File contents are not a valid ${declared} payload.`,
      );
    }

    // From the frame, never the body — see the class doc.
    const tenantId = this.tenants.requireTenantId();
    const key = `tenants/${tenantId}/${accepted.category}/${crypto.randomUUID()}.${accepted.extension}`;

    // `inline` for images, the S3 module's `attachment` default for models.
    //
    // These objects exist to be rendered — a coin symbol, an item texture, an NPC skin —
    // and `attachment` is what makes a browser download rather than display them. The
    // reason that default exists (user-supplied bytes served inline from an origin that
    // shares cookies with the app can execute as script there) does not apply: the bytes
    // are type-sniffed above, so only real PNG/JPEG/WEBP reaches this line, and
    // S3_PUBLIC_URL_BASE points at the bucket's own origin, not the app's. Models stay
    // `attachment`: nothing renders a JSON model straight from its URL.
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
