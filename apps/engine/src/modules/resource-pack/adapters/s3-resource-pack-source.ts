import { Injectable } from "@nestjs/common";
import { S3DownloadStalledError, S3Service } from "engine/modules/s3";
import type { ResourcePackSource } from "engine/modules/resource-pack/ports/resource-pack-source.port.ts";

/**
 * A build reads 30+ objects one after the other, and a GET that stalls mid-response must not cost
 * the whole attempt: three such attempts failed the publication. The stalls seen in production were
 * Bun's node:https handler, not OVH (S3Service now sends through fetch); asking again stays as the
 * net for a connection that really does die.
 */
const SOURCE_READ_ATTEMPTS = 3;

@Injectable()
export class S3ResourcePackSource implements ResourcePackSource {
  /** No byte for this long means a dead connection, not a slow one: sources are a few hundred KB. */
  stallTimeoutMs = 10_000;

  constructor(private readonly s3: S3Service) {}

  async read(objectKey: string, maxBytes: number): Promise<Buffer> {
    // Bundled Gesture sources are retained privately at capture time, one object per clip bundle.
    const privateBucket = /^gesture-sources\/v1\/[a-f0-9]{64}\.zip$/.test(objectKey);
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.s3.download(objectKey, {
          maxBytes,
          privateBucket,
          stallTimeoutMs: this.stallTimeoutMs,
        });
        return result.buffer;
      } catch (error) {
        if (!(error instanceof S3DownloadStalledError) || attempt >= SOURCE_READ_ATTEMPTS) throw error;
      }
    }
  }
}
