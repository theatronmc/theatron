import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { Request } from "express";
import type {
  ExtensionManifest,
  ExtensionRelease as ReleaseEnvelope,
} from "@apeyron-engineering/shared-types/extensions";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import type { ExtensionRelease } from "../database/entities/extension-release.entity.ts";
import { ExtensionReleaseRepository } from "../database/repositories/extension-release.repository.ts";
import { inspectExtensionArtifact } from "../artifacts/inspect-extension-artifact.ts";
import { readExtensionUpload } from "../artifacts/read-extension-upload.ts";
import { FIRST_PARTY_PUBLISHER, PLATFORM_ACTOR_ID } from "../domain/first-party-releases.ts";

type Admission = { bytes: Buffer; title: string; description: string; release: unknown };

@Injectable()
export class ExtensionCatalogService {
  constructor(
    private readonly releases: ExtensionReleaseRepository,
    private readonly s3: S3Service,
  ) {}

  /** The release pipeline's door (ADR-0114): repository-built packages only. */
  async admitFirstParty(req: Request) {
    const upload = await readExtensionUpload(req);
    return this.admit({ bytes: upload.bytes, ...upload.metadata });
  }

  /** The one admission path: inspect, check the publisher, store the bytes, record the row. */
  async admit(upload: Admission) {
    const { manifest, release, runtimeAbi } = await inspectExtensionArtifact(upload.bytes, upload.release);
    if (release.provenance.publisher !== FIRST_PARTY_PUBLISHER)
      throw new BadRequestException(`Only ${FIRST_PARTY_PUBLISHER} releases are admitted by the release pipeline`);
    return this.summary(await this.releases.admitFirstParty(await this.store(upload, manifest, release, runtimeAbi)));
  }

  private async store(upload: Admission, manifest: ExtensionManifest, release: ReleaseEnvelope, runtimeAbi: number) {
    const artifactKey = `extensions/artifacts/${release.artifactSha256}.jar`;
    try {
      await this.s3.uploadPrivate({ buffer: upload.bytes, contentType: "application/java-archive" }, artifactKey);
    } catch {
      throw new ServiceUnavailableException("Private extension artifact storage is unavailable");
    }
    // A rejected transaction may leave an inert content-addressed object. Never delete it
    // here: a concurrent admitted release may reference the same digest.
    return {
      extensionId: manifest.id,
      version: manifest.version,
      target: release.target,
      runtimeAbi,
      title: upload.title,
      description: upload.description,
      visibility: "public" as const,
      manifest,
      releaseEnvelope: release,
      artifactSha256: release.artifactSha256,
      artifactSize: upload.bytes.length,
      artifactKey,
      admittedBy: PLATFORM_ACTOR_ID,
    };
  }

  private summary(row: ExtensionRelease) {
    return {
      id: row.id,
      extensionId: row.extensionId,
      version: row.version,
      target: row.target,
      createdAt: row.createdAt,
    };
  }
}
