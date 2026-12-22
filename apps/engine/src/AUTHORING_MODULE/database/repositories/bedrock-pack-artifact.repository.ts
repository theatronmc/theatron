import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { DataSource, Repository } from "typeorm";
import type { ResourcePackBedrockPack, ResourcePackExactTarget } from "@apeyron-engineering/shared-types";
import { isUniqueViolation } from "../../../shared/pg-errors.ts";
import { BedrockPackArtifactEntity } from "../entities/bedrock-pack-artifact.entity.ts";

export type PublishedBedrockPack = ResourcePackBedrockPack & {
  exactTarget: ResourcePackExactTarget;
  packObjectKey: string;
  packPublicUrl: string;
  mappingsObjectKey: string;
  mappingsPublicUrl: string;
};

@Injectable()
export class BedrockPackArtifactRepository {
  private readonly repo: Repository<BedrockPackArtifactEntity>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(BedrockPackArtifactEntity);
  }

  async findOrCreate(input: PublishedBedrockPack): Promise<BedrockPackArtifactEntity> {
    const key = { exactTarget: input.exactTarget, packSha256: input.sha256, mappingsSha256: input.mappingsSha256 };
    const existing = await this.repo.findOneBy(key);
    if (existing) return assertSame(existing, input);
    try {
      return await this.repo.save(
        this.repo.create({
          ...key,
          uuid: input.uuid,
          version: input.version,
          sizeBytes: String(input.sizeBytes),
          packObjectKey: input.packObjectKey,
          packPublicUrl: input.packPublicUrl,
          mappingsSizeBytes: String(input.mappingsSizeBytes),
          mappingsObjectKey: input.mappingsObjectKey,
          mappingsPublicUrl: input.mappingsPublicUrl,
        }),
      );
    } catch (error) {
      const raced = isUniqueViolation(error) ? await this.repo.findOneBy(key) : null;
      if (raced) return assertSame(raced, input);
      throw error;
    }
  }
}

function assertSame(stored: BedrockPackArtifactEntity, input: PublishedBedrockPack): BedrockPackArtifactEntity {
  const same =
    stored.uuid === input.uuid &&
    JSON.stringify(stored.version) === JSON.stringify(input.version) &&
    Number(stored.sizeBytes) === input.sizeBytes &&
    Number(stored.mappingsSizeBytes) === input.mappingsSizeBytes &&
    stored.packPublicUrl === input.packPublicUrl &&
    stored.mappingsPublicUrl === input.mappingsPublicUrl;
  if (!same) throw new InternalServerErrorException("Stored Bedrock Pack metadata conflicts with its content hash");
  return stored;
}
