import { ConfigService } from "@nestjs/config";
import { Injectable } from "@nestjs/common";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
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
} from "engine/modules/resource-pack/ports/resource-pack-artifact-storage.port.ts";
import {
  ImmutableResourcePackPublisher,
  type ResourcePackObjectMetadata,
  type ResourcePackObjectStore,
  type ResourcePackObjectWrite,
} from "engine/modules/resource-pack/services/immutable-resource-pack-publisher.ts";
import { resourcePackStorageSettings } from "engine/shared/environment/resource-pack.ts";

/**
 * Deadlines for one object-store call. The SDK sets none by default, so a stalled socket would
 * hold a worker slot forever while BullMQ keeps renewing the job's lock. A PUT may carry a
 * 128 MB pack, so it gets the longer budget.
 */
const HEAD_TIMEOUT_MS = 30_000;
const PUT_TIMEOUT_MS = 300_000;

@Injectable()
export class S3ResourcePackArtifactStorage implements ResourcePackArtifactStorage {
  constructor(private readonly config: ConfigService) {}

  private publisherInstance?: ImmutableResourcePackPublisher;

  publish(bytes: Buffer, artifact: ResourcePackArtifact): Promise<StoredResourcePackArtifact> {
    return this.publisher().publish(bytes, artifact);
  }

  publishBedrock(
    files: ResourcePackBedrockFiles,
    exactTarget: ResourcePackExactTarget,
    pack: ResourcePackBedrockPack,
  ): Promise<StoredBedrockPack> {
    return this.publisher().publishBedrock(files, exactTarget, pack);
  }

  private publisher(): ImmutableResourcePackPublisher {
    this.publisherInstance ??= createPublisher(storageConfig(this.config));
    return this.publisherInstance;
  }
}

class S3ResourcePackObjectStore implements ResourcePackObjectStore {
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    private readonly config: ReturnType<typeof storageConfig>,
  ) {
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.pathStyle,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
    });
  }

  async head(objectKey: string): Promise<ResourcePackObjectMetadata | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }), {
        abortSignal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
      });
      return {
        contentLength: head.ContentLength,
        contentType: head.ContentType,
        contentDisposition: head.ContentDisposition,
        cacheControl: head.CacheControl,
        sha256: head.Metadata?.sha256,
      };
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404 ||
        (error as { name?: string }).name === "NotFound"
      ) {
        return null;
      }
      throw error;
    }
  }

  async putIfAbsent(request: ResourcePackObjectWrite): Promise<"created" | "exists"> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: request.objectKey,
          Body: request.bytes,
          ContentLength: request.contentLength,
          ContentType: request.contentType,
          ContentDisposition: request.contentDisposition,
          CacheControl: request.cacheControl,
          ACL: this.config.publicReadAcl ? "public-read" : undefined,
          IfNoneMatch: "*",
          Metadata: { sha256: request.sha256! },
        }),
        { abortSignal: AbortSignal.timeout(PUT_TIMEOUT_MS) },
      );
      return "created";
    } catch (error) {
      if (isPreconditionFailure(error)) return "exists";
      throw error;
    }
  }
}

function createPublisher(config: ReturnType<typeof storageConfig>) {
  return new ImmutableResourcePackPublisher(new S3ResourcePackObjectStore(config.bucket, config), config.publicBase);
}

function storageConfig(config: ConfigService) {
  const defaults = config.get<{ bucket: string; region: string; endpoint: string; publicBase: string }>("packStorage");
  const env = resourcePackStorageSettings();
  const required = (name: string, configured: string | undefined, fallback?: string) => {
    const value = configured ?? fallback;
    if (!value) {
      throw new Error(`${name} is required for resource-pack artifact storage`);
    }
    return value;
  };
  return {
    bucket: required("RESOURCE_PACK_S3_BUCKET", env.bucket, defaults?.bucket),
    region: required("RESOURCE_PACK_S3_REGION", env.region, defaults?.region),
    endpoint: required("RESOURCE_PACK_S3_ENDPOINT", env.endpoint, defaults?.endpoint),
    publicBase: required("RESOURCE_PACK_S3_PUBLIC_URL_BASE", env.publicBase, defaults?.publicBase),
    publicReadAcl: defaults !== undefined,
    pathStyle: env.pathStyle,
    accessKey: required("RESOURCE_PACK_S3_ACCESS_KEY", env.accessKey),
    secretKey: required("RESOURCE_PACK_S3_SECRET_KEY", env.secretKey),
  };
}

function isPreconditionFailure(error: unknown): boolean {
  const candidate = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  // 409: a concurrent conditional write of the same key, e.g. a retried build's upload still running.
  return (
    candidate.name === "PreconditionFailed" ||
    candidate.$metadata?.httpStatusCode === 412 ||
    candidate.$metadata?.httpStatusCode === 409
  );
}
