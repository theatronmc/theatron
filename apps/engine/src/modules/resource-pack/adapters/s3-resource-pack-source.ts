import { Injectable } from "@nestjs/common";
import { S3DownloadStalledError, S3Service } from "engine/modules/s3";
import type { ResourcePackSource } from "engine/modules/resource-pack/ports/resource-pack-source.port.ts";

const SOURCE_READ_ATTEMPTS = 3;

@Injectable()
export class S3ResourcePackSource implements ResourcePackSource {
  stallTimeoutMs = 10_000;

  constructor(private readonly s3: S3Service) {}

  async read(objectKey: string, maxBytes: number): Promise<Buffer> {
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
