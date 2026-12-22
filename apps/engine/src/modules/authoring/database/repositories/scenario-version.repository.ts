import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { ScenarioVersion } from "engine/modules/authoring/database/entities/scenario-version.entity.ts";

@Injectable()
export class ScenarioVersionRepository extends TenantScopedRepository<ScenarioVersion> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(ScenarioVersion), tenantCtx);
  }

  findById(id: string): Promise<ScenarioVersion | null> {
    return this.findOneBy({ id });
  }
}
