import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ItemImportReceipt } from "../entities/item-import-receipt.entity.ts";

@Injectable()
export class ItemImportReceiptRepository extends TenantScopedRepository<ItemImportReceipt> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ItemImportReceipt), tenantCtx);
  }

  findByIdentity(operationId: string, modelId: string): Promise<ItemImportReceipt | null> {
    return this.findOneBy({ operationId, modelId });
  }

  async claim(
    manager: EntityManager,
    operationId: string,
    modelId: string,
    definitionId: string,
  ): Promise<{ claimed: boolean; definitionId: string }> {
    const tenantId = this.tenantCtx.requireTenantId();
    const inserted = await manager
      .createQueryBuilder()
      .insert()
      .into(ItemImportReceipt)
      .values({ tenantId, operationId, modelId, definitionId })
      .orIgnore()
      .returning("definition_id")
      .execute();
    // TypeORM derives `identifiers` from supplied primary keys even when PostgreSQL
    // skipped the row through ON CONFLICT DO NOTHING. Only RETURNING proves this
    // transaction won the receipt claim.
    if (Array.isArray(inserted.raw) && inserted.raw.length > 0) return { claimed: true, definitionId };
    const existing = await manager.findOneByOrFail(ItemImportReceipt, {
      tenantId,
      operationId,
      modelId,
    });
    return { claimed: false, definitionId: existing.definitionId };
  }
}
