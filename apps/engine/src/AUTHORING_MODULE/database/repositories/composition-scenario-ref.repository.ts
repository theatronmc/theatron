import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { CompositionScenarioRef } from "../entities/composition-scenario-ref.entity.ts";

@Injectable()
export class CompositionScenarioRefRepository extends TenantScopedRepository<CompositionScenarioRef> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(CompositionScenarioRef), tenantCtx);
  }

  findById(id: string): Promise<CompositionScenarioRef | null> {
    return this.findOne({
      where: { id },
      relations: { scenarioVersion: { scenario: true } },
    });
  }

  findByComposition(compositionId: string): Promise<CompositionScenarioRef[]> {
    return this.find({
      where: { compositionId },
      relations: { scenarioVersion: { scenario: true } },
      order: { createdAt: "DESC" },
    });
  }

  findByCompositionAndVersion(
    compositionId: string,
    scenarioVersionId: string,
  ): Promise<CompositionScenarioRef | null> {
    return this.findOneBy({ compositionId, scenarioVersionId });
  }
}
