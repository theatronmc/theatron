import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Definition } from "../entities/definition.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

@Injectable()
export class DefinitionRepository extends TenantScopedRepository<Definition> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Definition), tenantCtx);
  }

  findById(id: string): Promise<Definition | null> {
    return this.findOneBy({ id });
  }

  /** Every definition in a scenario, optionally narrowed to one kind. Newest first. */
  findByScenario(scenarioId: string, kind?: string): Promise<Definition[]> {
    return this.find({
      where: kind ? { scenarioId, kind } : { scenarioId },
      order: { updatedAt: "DESC" },
    });
  }

  /** The whole content set for one scenario — what publishing serialises into a package. */
  findAllInScenario(scenarioId: string): Promise<Definition[]> {
    return this.find({ where: { scenarioId }, order: { kind: "ASC", key: "ASC" } });
  }

  findByScenarioKey(scenarioId: string, key: string): Promise<Definition | null> {
    return this.findOneBy({ scenarioId, key });
  }

  /** Whether a (kind, key) is already taken in this scenario — the friendly pre-check. */
  existsByKey(scenarioId: string, kind: string, key: string): Promise<boolean> {
    return this.exists({ where: { scenarioId, kind, key } });
  }
}
