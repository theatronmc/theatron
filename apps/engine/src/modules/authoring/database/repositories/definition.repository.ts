import { Injectable } from "@nestjs/common";
import { DataSource, type DeepPartial } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { Definition } from "engine/modules/authoring/database/entities/definition.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

@Injectable()
export class DefinitionRepository extends TenantScopedRepository<Definition> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Definition), tenantCtx);
  }

  findById(id: string): Promise<Definition | null> {
    return this.findOneBy({ id });
  }

  /** Adds a definition to a scenario, stamped with the current tenant. */
  add(definition: DeepPartial<Definition>): Promise<Definition> {
    return this.save(definition);
  }

  /** Applies the changes to the definition's columns. */
  async edit(id: string, changes: Partial<Definition>): Promise<void> {
    // TypeORM's deep partial maps the jsonb `body` to a type that a validated object does not satisfy.
    await this.update({ id }, changes as unknown as QueryDeepPartialEntity<Definition>);
  }

  /** Deletes the definition. The number of definitions deleted. */
  remove(id: string): Promise<number> {
    return this.delete({ id });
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
