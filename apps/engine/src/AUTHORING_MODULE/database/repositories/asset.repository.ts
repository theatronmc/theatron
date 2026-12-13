import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Asset } from "../entities/asset.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

@Injectable()
export class AssetRepository extends TenantScopedRepository<Asset> {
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

  async updateMetadata(
    hash: string,
    metadata: Pick<Asset, "contentType" | "filename">,
  ): Promise<void> {
    await this.update({ hash }, metadata);
  }

  /** Resolve the assets a package references, so a dangling hash is caught before publish. */
  findByHashes(hashes: string[]): Promise<Asset[]> {
    if (hashes.length === 0) return Promise.resolve([]);
    return this.find({ where: hashes.map((hash) => ({ hash })) });
  }
}
