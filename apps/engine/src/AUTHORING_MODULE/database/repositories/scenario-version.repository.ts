import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ScenarioVersion } from "../entities/scenario-version.entity.ts";

@Injectable()
export class ScenarioVersionRepository extends TenantScopedRepository<ScenarioVersion> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ScenarioVersion), tenantCtx);
  }

  findById(id: string): Promise<ScenarioVersion | null> {
    return this.findOneBy({ id });
  }
}
