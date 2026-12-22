import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { CompositionScenarioRef } from "engine/modules/authoring/database/entities/composition-scenario-ref.entity.ts";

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

  /** Links a scenario version to the composition. */
  link(compositionId: string, scenarioVersionId: string): Promise<CompositionScenarioRef> {
    return this.save({ compositionId, scenarioVersionId });
  }

  /** Removes the link. The number of links removed, 0 when it does not exist. */
  unlink(id: string): Promise<number> {
    return this.delete({ id });
  }

  findByCompositionAndVersion(
    compositionId: string,
    scenarioVersionId: string,
  ): Promise<CompositionScenarioRef | null> {
    return this.findOneBy({ compositionId, scenarioVersionId });
  }
}
