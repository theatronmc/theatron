import { Injectable } from "@nestjs/common";
import { DataSource, QueryFailedError, Repository } from "typeorm";
import type { RuntimeSnapshotManifest } from "@apeyron-engineering/shared-types";
import { RuntimeSnapshot } from "engine/modules/authoring/database/entities/runtime-snapshot.entity.ts";
import type { RuntimeSnapshots } from "engine/modules/authoring/ports/deployment-records.ts";

@Injectable()
export class RuntimeSnapshotRepository implements RuntimeSnapshots {
  private readonly repo: Repository<RuntimeSnapshot>;

  constructor(dataSource: DataSource) {
    this.repo = dataSource.getRepository(RuntimeSnapshot);
  }

  findByContentHash(contentHash: string): Promise<RuntimeSnapshot | null> {
    return this.repo.findOneBy({ contentHash });
  }

  async findOrCreate(input: {
    contentHash: string;
    formatVersion: number;
    canonicalJson: string;
    manifest: RuntimeSnapshotManifest;
    sizeBytes: string;
  }): Promise<RuntimeSnapshot> {
    const existing = await this.findByContentHash(input.contentHash);
    if (existing) return existing;
    try {
      return await this.repo.save(this.repo.create(input));
    } catch (error) {
      if (isPostgresError(error, "23505")) {
        const raced = await this.findByContentHash(input.contentHash);
        if (raced) return raced;
      }
      throw error;
    }
  }
}

function isPostgresError(error: unknown, code: string): boolean {
  return error instanceof QueryFailedError && (error.driverError as { code?: string }).code === code;
}
