import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Intent } from "../entities/intent.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

/**
 * The intents ledger, on the tenant seam (ADR-0007). Extending `TenantScopedRepository` is
 * half of the append-only guarantee — there is no inherited `remove`/`delete` that skips the
 * tenant filter — and the migration's trigger is the other half. Every read here is confined
 * to the caller's tenant, so an intentId from another tenant's plugin cannot settle this
 * tenant's row.
 */
@Injectable()
export class IntentRepository extends TenantScopedRepository<Intent> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Intent), tenantCtx);
  }

  findById(id: string): Promise<Intent | null> {
    return this.findOneBy({ id });
  }
}
