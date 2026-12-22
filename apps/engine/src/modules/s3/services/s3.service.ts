import { createHash } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import {
  S3Client,
  type S3ClientConfig,
  PutObjectCommand,
  CopyObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectAclCommand,
  type GetObjectCommandOutput,
  type ObjectCannedACL,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { FetchHttpHandler } from "@smithy/fetch-http-handler";
import { objectStorageSettings } from "engine/shared/environment/object-storage.ts";

export interface UploadBody {
  buffer: Buffer;
  contentType: string;
}

export interface UploadOptions {
  contentDisposition?: string;
  cacheControl?: string;
}

export type ByteRange = { offset: number; length: number } | { suffixLength: number };

function rangeHeader(range: ByteRange): string {
  return "suffixLength" in range
    ? `bytes=-${range.suffixLength}`
    : `bytes=${range.offset}-${range.offset + range.length - 1}`;
}

export interface DownloadedObject {
  buffer: Buffer;
  contentType?: string;
  contentLength?: number;
}

export function publicObjectUrl(key: string): string | null {
  const base = objectStorageSettings().publicUrlBase;
  return base ? `${base}/${key}` : null;
}

export class S3DownloadStalledError extends Error {
  constructor(stallTimeoutMs: number) {
    super(`S3 download stalled for ${stallTimeoutMs}ms.`);
    this.name = "S3DownloadStalledError";
  }
}

@Injectable()
export class S3Service {
  /** Hard cap imposed by the S3 `DeleteObjects` API. */
  private static readonly DELETE_BATCH_SIZE = 1000;

  private readonly logger = new Logger(S3Service.name);

  private get bucket(): string {
    const { bucket } = objectStorageSettings();
    if (!bucket) throw new Error("S3 is not configured (S3_BUCKET is unset).");
    return bucket;
  }

  // Buckets with ACLs disabled reject a canned ACL, so an empty setting must send no header.
  private get acl(): ObjectCannedACL | undefined {
    return objectStorageSettings().defaultAcl as ObjectCannedACL | undefined;
  }

  // Lazy: the AWS SDK throws "Region is missing" at construction.
  private _client?: S3Client;
  private get client(): S3Client {
    this._client ??= this.createClient();
    return this._client;
  }

  // The SDK's default checksums would sign a CRC32 of the empty body the presigner sees into the URL.
  private _presignClient?: S3Client;
  private get presignClient(): S3Client {
    this._presignClient ??= this.createClient({ requestChecksumCalculation: "WHEN_REQUIRED" });
    return this._presignClient;
  }

  private createClient(overrides: Pick<S3ClientConfig, "requestChecksumCalculation"> = {}): S3Client {
    const settings = objectStorageSettings();
    const { region } = settings;
    if (!region) throw new Error("S3 is not configured (S3_REGION is unset).");
    const accessKeyId = settings.accessKey;
    const secretAccessKey = settings.secretKey;
    return new S3Client({
      region,
      endpoint: settings.endpoint,
      // MinIO and most self-hosted gateways only speak path-style.
      forcePathStyle: settings.forcePathStyle,
      // A partial or empty pair suppresses the SDK's default credential chain, including IAM roles.
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
      // Under Bun, a node:https response body can stop mid-object at a 16 KiB boundary.
      requestHandler: new FetchHttpHandler(),
      ...overrides,
    });
  }

  async upload(body: UploadBody, key: string, options: UploadOptions = {}): Promise<string> {
    const acl = this.acl;
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body.buffer,
          ContentType: body.contentType,
          ContentLength: body.buffer.length,
          ContentDisposition: options.contentDisposition ?? "attachment",
          ...(options.cacheControl ? { CacheControl: options.cacheControl } : {}),
          ...(acl ? { ACL: acl } : {}),
        }),
      );
      return this.getPublicUrl(key);
    } catch (error) {
      return this.fail("s3.upload_failed", key, error);
    }
  }

  private get privateBucket(): string {
    const settings = objectStorageSettings();
    const bucket = settings.privateBucket;
    if (!bucket || bucket === settings.bucket)
      throw new Error("S3_PRIVATE_BUCKET must name a separate, private bucket.");
    return bucket;
  }

  async presignPrivateGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 60)
      throw new Error("Private artifact grants must expire within 60 seconds");
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.privateBucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  async uploadPrivate(body: UploadBody, key: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.privateBucket,
        Key: key,
        Body: body.buffer,
        ContentType: body.contentType,
        ContentLength: body.buffer.length,
        ContentDisposition: "attachment",
        CacheControl: "private, no-store",
      }),
    );
  }

  async uploadDependency(body: UploadBody, key: string): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body.buffer,
          ContentType: body.contentType,
          ContentLength: body.buffer.length,
          ContentDisposition: "attachment",
          CacheControl: "private, no-store",
        }),
      );
    } catch (error) {
      this.fail("s3.upload_failed", key, error);
    }
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const acl = this.acl;
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: toKey,
          CopySource: `${this.bucket}/${fromKey.split("/").map(encodeURIComponent).join("/")}`,
          MetadataDirective: "COPY",
          ...(acl ? { ACL: acl } : {}),
        }),
      );
    } catch (error) {
      this.fail("s3.copy_failed", toKey, error);
    }
  }

  async uploadFile(file: File, key: string, options: UploadOptions = {}): Promise<string> {
    const buffer = Buffer.from(await file.arrayBuffer());
    return this.upload({ buffer, contentType: file.type }, key, options);
  }

  async download(
    key: string,
    options?: { maxBytes?: number; privateBucket?: boolean; stallTimeoutMs?: number; range?: ByteRange },
  ): Promise<DownloadedObject> {
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
      throw new Error("S3 download maxBytes must be a positive safe integer.");
    }
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const out = await this.streamObject("s3.download_failed", key, options, (contentLength) => {
      if (maxBytes !== undefined && contentLength !== undefined && contentLength > maxBytes) {
        throw new Error("S3 object exceeds the permitted download size.");
      }
      return (chunk) => {
        totalBytes += chunk.byteLength;
        if (maxBytes !== undefined && totalBytes > maxBytes) {
          throw new Error("S3 object exceeds the permitted download size.");
        }
        chunks.push(chunk);
      };
    });
    return {
      buffer: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))),
      contentType: out.ContentType,
      contentLength: out.ContentLength,
    };
  }

  async sha256Of(key: string, options?: { stallTimeoutMs?: number }): Promise<string> {
    const hash = createHash("sha256");
    await this.streamObject("s3.digest_failed", key, options, () => (chunk) => {
      hash.update(chunk);
    });
    return hash.digest("hex");
  }

  private async streamObject(
    event: string,
    key: string,
    options: { privateBucket?: boolean; stallTimeoutMs?: number; range?: ByteRange } | undefined,
    begin: (contentLength: number | undefined) => (chunk: Uint8Array) => void,
  ): Promise<GetObjectCommandOutput> {
    const stallTimeoutMs = options?.stallTimeoutMs ?? 30_000;
    const abort = new AbortController();
    const stalled = new Promise<never>((_, reject) => {
      abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true });
    });
    stalled.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armStallTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(new S3DownloadStalledError(stallTimeoutMs)), stallTimeoutMs);
    };
    let body: unknown;
    try {
      if (!Number.isSafeInteger(stallTimeoutMs) || stallTimeoutMs < 1) {
        throw new Error("S3 download stallTimeoutMs must be a positive safe integer.");
      }
      armStallTimer();
      const out = await Promise.race([
        this.client.send(
          new GetObjectCommand({
            Bucket: options?.privateBucket ? this.privateBucket : this.bucket,
            Key: key,
            ...(options?.range ? { Range: rangeHeader(options.range) } : {}),
          }),
          { abortSignal: abort.signal },
        ),
        stalled,
      ]);
      body = out.Body;
      const consume = begin(out.ContentLength);
      if (!body || typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] !== "function") {
        throw new Error("S3 object body is not readable.");
      }
      const iterator = (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
      while (true) {
        armStallTimer();
        const next = await Promise.race([iterator.next(), stalled]);
        if (next.done) break;
        consume(next.value);
      }
      return out;
    } catch (error) {
      // A fetch body is a web stream with no `destroy`: aborting the request cancels it.
      (body as { destroy?: () => void } | undefined)?.destroy?.();
      if (!abort.signal.aborted) abort.abort(error);
      return this.fail(event, key, error);
    } finally {
      clearTimeout(timer);
    }
  }

  async applyDefaultAcl(key: string): Promise<void> {
    const acl = this.acl;
    if (!acl) return;
    try {
      await this.client.send(new PutObjectAclCommand({ Bucket: this.bucket, Key: key, ACL: acl }));
    } catch (error) {
      this.fail("s3.acl_failed", key, error);
    }
  }

  async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    try {
      do {
        const out = await this.client.send(
          new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const object of out.Contents ?? []) if (object.Key) keys.push(object.Key);
        token = out.IsTruncated ? out.NextContinuationToken : undefined;
      } while (token);
      return keys;
    } catch (error) {
      return this.fail("s3.list_failed", prefix, error);
    }
  }

  /**
   * The returned headers are part of the signature, so the uploader must send them. No ACL is
   * signed: OVH ignores a canned ACL in a presigned URL's query.
   */
  async presignPutUrl(
    key: string,
    options: { contentType: string; contentDisposition: string; cacheControl: string; ttlSeconds: number },
  ): Promise<{ url: string; headers: Record<string, string> }> {
    const headers = {
      "Content-Type": options.contentType,
      "Content-Disposition": options.contentDisposition,
      "Cache-Control": options.cacheControl,
      "If-None-Match": "*",
    };
    const url = await getSignedUrl(
      this.presignClient,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: headers["Content-Type"],
        ContentDisposition: headers["Content-Disposition"],
        CacheControl: headers["Cache-Control"],
        IfNoneMatch: headers["If-None-Match"],
      }),
      {
        expiresIn: options.ttlSeconds,
        signableHeaders: new Set(Object.keys(headers).map((name) => name.toLowerCase())),
      },
    );
    return { url, headers };
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      this.fail("s3.delete_failed", key, error);
    }
  }

  // `DeleteObjects` answers 200 with a per-key `Errors[]` array, so each response is inspected.
  async deleteMany(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const summary = this.summarizeKeys(keys);
    for (let i = 0; i < keys.length; i += S3Service.DELETE_BATCH_SIZE) {
      const chunk = keys.slice(i, i + S3Service.DELETE_BATCH_SIZE);
      let errors: { Key?: string; Code?: string; Message?: string }[] = [];
      try {
        const out = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: chunk.map((Key) => ({ Key })) },
          }),
        );
        errors = out.Errors ?? [];
      } catch (error) {
        this.fail("s3.delete_batch_failed", summary, error);
      }
      if (errors.length > 0) {
        const first = errors[0];
        this.fail(
          "s3.delete_batch_partial_failure",
          this.summarizeKeys(errors.map((e) => e.Key ?? "")),
          new Error(
            `S3 failed to delete ${errors.length} of ${chunk.length} objects` +
              (first ? `: ${first.Code ?? "Unknown"} — ${first.Message ?? ""}` : ""),
          ),
        );
      }
    }
  }

  async deleteByPublicUrl(url: string): Promise<void> {
    const key = this.extractKeyFromUrl(url);
    if (key) await this.delete(key);
  }

  async head(key: string): Promise<HeadObjectCommandOutput | null> {
    try {
      return await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (error as { name?: string }).name === "NotFound") {
        return null;
      }
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  presignGetUrl(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  }

  getPublicUrl(key: string): string {
    return publicObjectUrl(key) ?? key;
  }

  extractKeyFromUrl(url: string): string | null {
    const base = objectStorageSettings().publicUrlBase;
    if (!base) return null;
    const prefix = `${base}/`;
    return url.startsWith(prefix) ? url.slice(prefix.length) : null;
  }

  private summarizeKeys(keys: string[]): string {
    const sample = keys.slice(0, 3).join(",");
    return keys.length > 3 ? `${keys.length} keys (sample: ${sample}, …)` : `${keys.length} keys (${sample})`;
  }

  private fail(event: string, key: string, error: unknown): never {
    this.logger.error({
      event,
      key,
      err: error instanceof Error ? error : undefined,
    });
    throw error instanceof Error ? error : new Error(event);
  }
}
