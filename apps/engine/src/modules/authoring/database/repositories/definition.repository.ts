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

  add(definition: DeepPartial<Definition>): Promise<Definition> {
    return this.save(definition);
  }

  async edit(id: string, changes: Partial<Definition>): Promise<void> {
    // TypeORM's deep partial maps the jsonb `body` to a type that a validated object does not satisfy.
    await this.update({ id }, changes as unknown as QueryDeepPartialEntity<Definition>);
  }

  remove(id: string): Promise<number> {
    return this.delete({ id });
  }

  findByScenario(scenarioId: string, kind?: string): Promise<Definition[]> {
    return this.find({
      where: kind ? { scenarioId, kind } : { scenarioId },
      order: { updatedAt: "DESC" },
    });
  }

  findAllInScenario(scenarioId: string): Promise<Definition[]> {
    return this.find({ where: { scenarioId }, order: { kind: "ASC", key: "ASC" } });
  }

  findByScenarioKey(scenarioId: string, key: string): Promise<Definition | null> {
    return this.findOneBy({ scenarioId, key });
  }

  existsByKey(scenarioId: string, kind: string, key: string): Promise<boolean> {
    return this.exists({ where: { scenarioId, kind, key } });
  }
}
