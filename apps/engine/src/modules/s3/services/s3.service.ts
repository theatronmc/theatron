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
  /**
   * `Content-Disposition` for the stored object. Defaults to `"attachment"`: the
   * content type of an upload is chosen by the CLIENT (a multipart part's header, or
   * whatever a caller passes), so a hostile `image/svg+xml` or `text/html` object
   * served inline from an origin that shares cookies with the app executes as script
   * there. `"attachment"` makes the browser download it instead.
   *
   * Pass `"inline"` for objects you genuinely intend the browser to render — and serve
   * those from an origin separate from the app (see S3_PUBLIC_URL_BASE).
   */
  contentDisposition?: string;
  /** Explicit cache policy for immutable, content-addressed public assets. */
  cacheControl?: string;
}

/** Part of an object: `length` bytes from `offset`, or the last `suffixLength` bytes. */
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

/**
 * The public URL of an object in the public bucket, or `null` when no `S3_PUBLIC_URL_BASE` is set.
 * Pure, so a presenter can link an object without holding the service.
 */
export function publicObjectUrl(key: string): string | null {
  const base = objectStorageSettings().publicUrlBase;
  return base ? `${base}/${key}` : null;
}

/** A download abandoned because its response or next body chunk did not arrive in time. */
export class S3DownloadStalledError extends Error {
  constructor(stallTimeoutMs: number) {
    super(`S3 download stalled for ${stallTimeoutMs}ms.`);
    this.name = "S3DownloadStalledError";
  }
}

/**
 * Generic S3 object-storage wrapper (AWS SDK v3). Fully env-driven:
 * - S3_REGION / S3_ENDPOINT / S3_ACCESS_KEY / S3_SECRET_KEY / S3_BUCKET
 * - S3_PUBLIC_URL_BASE     — base for public object URLs (swap AWS / OVH / MinIO here)
 * - S3_FORCE_PATH_STYLE    — "true" for MinIO and most self-hosted gateways
 * - S3_DEFAULT_ACL         — canned ACL for uploads; UNSET means "send no ACL"
 *
 * Credentials are optional on purpose: leave S3_ACCESS_KEY/S3_SECRET_KEY empty and the
 * SDK's default provider chain runs, which is how an ECS task role / EKS IRSA / an
 * instance profile is picked up.
 */
@Injectable()
export class S3Service {
  /** Hard cap imposed by the S3 `DeleteObjects` API. */
  private static readonly DELETE_BATCH_SIZE = 1000;

  private readonly logger = new Logger(S3Service.name);

  /** Fail with a clear message rather than letting an empty bucket name reach the SDK. */
  private get bucket(): string {
    const { bucket } = objectStorageSettings();
    if (!bucket) throw new Error("S3 is not configured (S3_BUCKET is unset).");
    return bucket;
  }

  /**
   * Canned ACL, or `undefined` to send NO `x-amz-acl` header at all — which is what
   * modern buckets require. Since April 2023 new buckets default to Object Ownership =
   * "bucket owner enforced", where ACLs are DISABLED and a PutObject carrying a canned
   * ACL is rejected with `400 AccessControlListNotSupported`; Cloudflare R2 implements
   * no object ACLs whatsoever. Note `||` (not `??`): an empty `S3_DEFAULT_ACL=` must
   * mean "omit", and `??` would have sent an empty header instead.
   */
  private get acl(): ObjectCannedACL | undefined {
    return objectStorageSettings().defaultAcl as ObjectCannedACL | undefined;
  }

  // Built lazily so the engine boots even when S3 env is unset (the AWS SDK throws
  // "Region is missing" at construction). It only errors when S3 is actually used.
  private _client?: S3Client;
  private get client(): S3Client {
    this._client ??= this.createClient();
    return this._client;
  }

  /**
   * Signs presigned PUTs. The SDK's default flexible checksums would sign a CRC32 of the EMPTY
   * body the presigner sees into the URL, and storage would then refuse the real upload as a
   * checksum mismatch; this client adds a checksum only where an operation requires one.
   */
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
      // MinIO and most self-hosted/on-prem gateways only speak path-style. With a
      // custom endpoint the SDK still defaults to virtual-hosted addressing, i.e. it
      // would call http://<bucket>.localhost:9000 — which does not resolve.
      forcePathStyle: settings.forcePathStyle,
      // Static credentials ONLY when both are present. Passing a partial (or empty)
      // pair suppresses the SDK's default credential-provider chain, so a deployment
      // relying on an IAM role signs with an empty access key and every call fails
      // with 403 InvalidAccessKeyId instead of transparently using the role.
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
      // Bun's native fetch, not the SDK's default node:https handler. Under Bun (1.3.11) a
      // node:https response body stops mid-object at a 16 KiB boundary and never resumes: 23 of
      // 640 GETs from the production worker on 2026-11-03, against 0 of 640 through fetch.
      requestHandler: new FetchHttpHandler(),
      ...overrides,
    });
  }

  /** Upload raw bytes under `key`; returns the public URL. */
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

  /** Private artifacts never inherit the public bucket, ACL or URL configuration. */
  private get privateBucket(): string {
    const settings = objectStorageSettings();
    const bucket = settings.privateBucket;
    if (!bucket || bucket === settings.bucket)
      throw new Error("S3_PRIVATE_BUCKET must name a separate, private bucket.");
    return bucket;
  }

  /** Authorization belongs to the caller; only the separate private bucket is signed. */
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

  /**
   * Upload to the dependency mirror (`provider/` in the main bucket, ADR-0037): never with the
   * default ACL, since that prefix is private and read only through `presignGetUrl`. The Bedrock
   * sync pass (Sprint 194.2) is the engine-side writer; CI's mirror scripts write it the same way.
   */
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

  /**
   * Server-side copy inside the public bucket, headers and all: a content-addressed object moves
   * between namespaces (a tenant's assets, the catalog's) without passing through the engine.
   */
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

  /**
   * Upload a web `File` (e.g. from multipart) under `key`; returns the public URL.
   * `file.type` is attacker-controlled — see UploadOptions for why the stored object is
   * marked `attachment` unless you say otherwise.
   */
  async uploadFile(file: File, key: string, options: UploadOptions = {}): Promise<string> {
    const buffer = Buffer.from(await file.arrayBuffer());
    return this.upload({ buffer, contentType: file.type }, key, options);
  }

  /**
   * Reads a whole object — or, with `range`, just that part of it. `stallTimeoutMs` (default 30 s) bounds the wait for the response headers AND for
   * every body chunk; see {@link streamObject}.
   */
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

  /**
   * The SHA-256 of an object in the public bucket, hex, computed while streaming it: a large object
   * (a 220 MiB launcher Installer) is never held in memory. The same stall timeout as `download`.
   */
  async sha256Of(key: string, options?: { stallTimeoutMs?: number }): Promise<string> {
    const hash = createHash("sha256");
    await this.streamObject("s3.digest_failed", key, options, () => (chunk) => {
      hash.update(chunk);
    });
    return hash.digest("hex");
  }

  /**
   * GETs an object and hands each body chunk to the consumer `begin` returns once the headers are
   * in. `stallTimeoutMs` (default 30 s) bounds the wait for the response headers AND for every body
   * chunk: the SDK has no body timeout (its `requestTimeout` only logs a warning, and an abort signal
   * does not reach a body already streaming under Bun), so a socket that stalls mid-object would
   * otherwise hang the caller forever.
   */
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
      // Release the connection of an abandoned body instead of leaving it open behind the error.
      // A fetch body is a web stream with no `destroy`: aborting the request cancels it.
      (body as { destroy?: () => void } | undefined)?.destroy?.();
      if (!abort.signal.aborted) abort.abort(error);
      return this.fail(event, key, error);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Gives an existing object in the public bucket the configured canned ACL (`S3_DEFAULT_ACL`); a no-op
   * when none is configured. For objects a browser uploaded through `presignPutUrl`, which arrive private.
   */
  async applyDefaultAcl(key: string): Promise<void> {
    const acl = this.acl;
    if (!acl) return;
    try {
      await this.client.send(new PutObjectAclCommand({ Bucket: this.bucket, Key: key, ACL: acl }));
    } catch (error) {
      this.fail("s3.acl_failed", key, error);
    }
  }

  /** Every key under `prefix` in the public bucket, across as many listing pages as it takes. */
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
   * A presigned PUT into the public bucket, for a browser to upload an object the engine must never
   * carry (Sprint 180: a launcher Installer). Answers the URL and the headers the uploader MUST send
   * — they are part of the signature. `If-None-Match: *` makes the write conditional, so a URL
   * replayed after the object exists cannot overwrite what the engine already checked. No ACL is
   * signed: OVH ignores a canned ACL carried in a presigned URL's query, so the uploaded object is
   * private until the engine calls `applyDefaultAcl` on it.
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

  /**
   * Delete many objects. `DeleteObjects` is hard-capped at 1000 keys per request, so
   * keys are sent in chunks. It also answers 200 with a per-key `Errors[]` array, so
   * every response is inspected: any reported failure throws, because callers (e.g.
   * account erasure) must never see a silent partial delete.
   */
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

  /**
   * HEAD an object; returns null only when it genuinely does not exist. Other errors
   * (403, network, timeout) are rethrown so `exists()` can't false-negative on an
   * object that is present but temporarily inaccessible.
   */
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

  /**
   * A short-lived presigned GET URL for a PRIVATE object (sprint 20, ADR-0037 amendment). The
   * dependency mirror is private, so the plugin cannot read a key directly; the engine mints a
   * URL that grants time-boxed read to exactly that key and returns it — the engine never
   * streams the bytes (invariant #7: it stays out of the artifact byte path). Minted per download,
   * so a stale `link.ready` never carries an expired URL. `getPublicUrl` stays for the public jar.
   */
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

  /** Log-safe description of a key batch: a count plus a few samples (keys may be PII). */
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
