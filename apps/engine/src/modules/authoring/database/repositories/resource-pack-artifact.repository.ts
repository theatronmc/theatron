import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { DataSource, QueryFailedError, Repository } from "typeorm";
import type { ResourcePackArtifact } from "@apeyron-engineering/shared-types";
import { ResourcePackArtifactEntity } from "engine/modules/authoring/database/entities/resource-pack-artifact.entity.ts";
import type {
  NewResourcePackArtifact,
  ResourcePackArtifacts,
} from "engine/modules/authoring/ports/resource-pack-build-ledger.ts";

@Injectable()
export class ResourcePackArtifactRepository implements ResourcePackArtifacts {
  private readonly repo: Repository<ResourcePackArtifactEntity>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(ResourcePackArtifactEntity);
  }

  findByTargetAndHash(exactTarget: string, artifactSha256: string) {
    return this.repo.findOneBy({
      exactTarget: exactTarget as never,
      artifactSha256,
    });
  }

  async findOrCreate(input: NewResourcePackArtifact) {
    const existing = await this.findByTargetAndHash(input.exactTarget, input.artifactSha256);
    if (existing) return assertSameArtifact(existing, input);
    try {
      return await this.repo.save(
        this.repo.create({
          exactTarget: input.exactTarget,
          artifactSha256: input.artifactSha256,
          minecraftSha1: input.minecraftSha1,
          uuid: input.uuid,
          sizeBytes: String(input.sizeBytes),
          packFormat: input.packFormat,
          protocolMin: input.protocolMin,
          protocolMax: input.protocolMax,
          objectKey: input.objectKey,
          publicUrl: input.publicUrl,
          entries: input.entries,
        }),
      );
    } catch (error) {
      if (postgresCode(error) === "23505") {
        const raced = await this.findByTargetAndHash(input.exactTarget, input.artifactSha256);
        if (raced) return assertSameArtifact(raced, input);
      }
      throw error;
    }
  }
}

function assertSameArtifact(
  stored: ResourcePackArtifactEntity,
  input: ResourcePackArtifact & { objectKey: string; publicUrl: string },
): ResourcePackArtifactEntity {
  const same =
    stored.minecraftSha1 === input.minecraftSha1 &&
    stored.uuid === input.uuid &&
    Number(stored.sizeBytes) === input.sizeBytes &&
    stored.packFormat === input.packFormat &&
    stored.protocolMin === input.protocolMin &&
    stored.protocolMax === input.protocolMax &&
    stored.objectKey === input.objectKey &&
    stored.publicUrl === input.publicUrl &&
    JSON.stringify(stored.entries) === JSON.stringify(input.entries);
  if (!same) {
    throw new InternalServerErrorException("Stored resource-pack artifact metadata conflicts with its content hash");
  }
  return stored;
}

function postgresCode(error: unknown): string | undefined {
  return error instanceof QueryFailedError ? (error.driverError as { code?: string }).code : undefined;
}
