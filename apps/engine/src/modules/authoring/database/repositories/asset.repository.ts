import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import type { StoredAssets } from "engine/modules/authoring/ports/deployment-records.ts";

@Injectable()
export class AssetRepository extends TenantScopedRepository<Asset> implements StoredAssets {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Asset), tenantCtx);
  }

  /** The dedup lookup: has this tenant already stored these exact bytes? */
  findByHash(hash: string): Promise<Asset | null> {
    return this.findOneBy({ hash });
  }

  findAll(): Promise<Asset[]> {
    return this.find({ order: { createdAt: "DESC" } });
  }

  /** Stores the record of an object that is already in the bucket, one per hash and tenant. */
  record(asset: Pick<Asset, "hash" | "filename" | "contentType" | "sizeBytes" | "storageKey">): Promise<Asset> {
    return this.save(asset);
  }

  async updateMetadata(hash: string, metadata: Pick<Asset, "contentType" | "filename">): Promise<void> {
    await this.update({ hash }, metadata);
  }

  /** Resolve the assets a package references, so a dangling hash is caught before publish. */
  findByHashes(hashes: string[]): Promise<Asset[]> {
    if (hashes.length === 0) return Promise.resolve([]);
    return this.find({ where: hashes.map((hash) => ({ hash })) });
  }
}
