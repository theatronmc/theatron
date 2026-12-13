import { createHash } from "node:crypto";
import type {
  ResourcePackArtifact,
  ResourcePackBedrockPack,
  ResourcePackExactTarget,
} from "@apeyron-engineering/shared-types";
import type {
  ResourcePackArtifactStorage,
  ResourcePackBedrockFiles,
  StoredBedrockPack,
  StoredResourcePackArtifact,
} from "../ports/resource-pack-artifact-storage.port.ts";

export const RESOURCE_PACK_CACHE_CONTROL =
  "public, max-age=31536000, immutable";

export interface ResourcePackObjectMetadata {
  contentLength?: number;
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
  sha256?: string;
}

export interface ResourcePackObjectWrite extends ResourcePackObjectMetadata {
  objectKey: string;
  bytes: Buffer;
  publicRead: true;
}

export interface ResourcePackObjectStore {
  head(objectKey: string): Promise<ResourcePackObjectMetadata | null>;
  putIfAbsent(request: ResourcePackObjectWrite): Promise<"created" | "exists">;
}

export type ResourcePackPublicFetch = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

/** One immutable public object: its key and everything its delivery headers and bytes must match. */
interface ImmutableObject {
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  contentDisposition: string;
}

export class ImmutableResourcePackPublisher implements ResourcePackArtifactStorage {
  constructor(
    private readonly objects: ResourcePackObjectStore,
    private readonly publicBase: string,
    private readonly fetchPublic: ResourcePackPublicFetch = fetch,
  ) {}

  publish(
    bytes: Buffer,
    artifact: ResourcePackArtifact,
  ): Promise<StoredResourcePackArtifact> {
    const prefix = `theatron-${artifact.exactTarget}-${artifact.artifactSha256.slice(0, 12)}`;
    return this.publishObject(bytes, {
      objectKey: `resource-packs/v1/${artifact.exactTarget}/${artifact.artifactSha256}.zip`,
      sha256: artifact.artifactSha256,
      sizeBytes: artifact.sizeBytes,
      contentType: "application/zip",
      contentDisposition: `attachment; filename="${prefix}.zip"`,
    });
  }

  async publishBedrock(
    files: ResourcePackBedrockFiles,
    exactTarget: ResourcePackExactTarget,
    pack: ResourcePackBedrockPack,
  ): Promise<StoredBedrockPack> {
    const prefix = `theatron-${exactTarget}-${pack.sha256.slice(0, 12)}`;
    const stored = await this.publishObject(files.pack, {
      objectKey: `resource-packs/v1/${exactTarget}/bedrock/${pack.sha256}.mcpack`,
      sha256: pack.sha256,
      sizeBytes: pack.sizeBytes,
      contentType: "application/zip",
      contentDisposition: `attachment; filename="${prefix}.mcpack"`,
    });
    // Packs whose art differs can share one mappings file: it is named after its own bytes only.
    const mappings = await this.publishObject(files.mappings, {
      objectKey: `resource-packs/v1/${exactTarget}/bedrock/mappings/${pack.mappingsSha256}.json`,
      sha256: pack.mappingsSha256,
      sizeBytes: pack.mappingsSizeBytes,
      contentType: "application/json",
      contentDisposition: `attachment; filename="theatron-${exactTarget}-${pack.mappingsSha256.slice(0, 12)}-mappings.json"`,
    });
    return {
      packObjectKey: stored.objectKey,
      packPublicUrl: stored.publicUrl,
      mappingsObjectKey: mappings.objectKey,
      mappingsPublicUrl: mappings.publicUrl,
    };
  }

  private async publishObject(bytes: Buffer, object: ImmutableObject): Promise<StoredResourcePackArtifact> {
    verifyDigest({ sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }, object);
    const existing = await this.objects.head(object.objectKey);
    if (!existing) {
      await this.objects.putIfAbsent({
        objectKey: object.objectKey,
        bytes,
        contentLength: bytes.length,
        contentType: object.contentType,
        contentDisposition: object.contentDisposition,
        cacheControl: RESOURCE_PACK_CACHE_CONTROL,
        publicRead: true,
        sha256: object.sha256,
      });
    }
    await this.verifyPublished(object);
    return { objectKey: object.objectKey, publicUrl: publicUrl(this.publicBase, object.objectKey) };
  }

  private async verifyPublished(object: ImmutableObject): Promise<void> {
    const head = await this.objects.head(object.objectKey);
    if (
      !head ||
      head.contentLength !== object.sizeBytes ||
      head.contentType !== object.contentType ||
      head.contentDisposition !== object.contentDisposition ||
      head.cacheControl !== RESOURCE_PACK_CACHE_CONTROL ||
      head.sha256 !== object.sha256
    ) {
      throw new Error("resource-pack object metadata verification failed");
    }
    const response = await this.fetchPublic(
      publicUrl(this.publicBase, object.objectKey),
      {
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) {
      throw new Error(
        `anonymous resource-pack verification returned ${response.status}`,
      );
    }
    if (
      response.headers.get("content-disposition") !== object.contentDisposition ||
      response.headers.get("cache-control") !== RESOURCE_PACK_CACHE_CONTROL ||
      response.headers.get("content-type")?.split(";", 1)[0] !== object.contentType
    ) {
      throw new Error(
        "anonymous resource-pack verification returned unexpected headers",
      );
    }
    const publicLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(publicLength) && publicLength !== object.sizeBytes) {
      throw new Error(
        "anonymous resource-pack verification returned an unexpected size",
      );
    }
    verifyDigest(await digestBounded(response, object.sizeBytes), object);
  }
}

function publicUrl(base: string, key: string): string {
  return `${base.replace(/\/+$/, "")}/${key}`;
}

function verifyDigest(
  digest: { sizeBytes: number; sha256: string },
  object: Pick<ImmutableObject, "sizeBytes" | "sha256">,
): void {
  if (digest.sizeBytes !== object.sizeBytes || digest.sha256 !== object.sha256) {
    throw new Error(
      "resource-pack artifact bytes do not match compiler metadata",
    );
  }
}

/**
 * Hashes the anonymous download as it streams. Buffering it would hold a second copy of a pack
 * of up to 128 MB beside the one just uploaded, for every build running at once.
 */
async function digestBounded(
  response: Response,
  expectedBytes: number,
): Promise<{ sizeBytes: number; sha256: string }> {
  if (!response.body) {
    throw new Error("anonymous resource-pack verification returned no body");
  }
  const reader = response.body.getReader();
  const hash = createHash("sha256");
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > expectedBytes) {
      await reader.cancel();
      throw new Error(
        "anonymous resource-pack verification exceeded the expected size",
      );
    }
    hash.update(value);
  }
  return { sizeBytes: total, sha256: hash.digest("hex") };
}
