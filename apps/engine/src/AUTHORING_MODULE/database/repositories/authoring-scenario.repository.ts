import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { AuthoringScenario } from "../entities/authoring-scenario.entity.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";

/** A draft plus the size of its definition set — what the picker renders per card. */
export interface ScenarioWithCount extends AuthoringScenario {
  definitionCount: number;
}

@Injectable()
export class AuthoringScenarioRepository extends TenantScopedRepository<AuthoringScenario> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(AuthoringScenario), tenantCtx);
  }

  findById(id: string): Promise<AuthoringScenario | null> {
    return this.findOneBy({ id });
  }

  findBySlug(slug: string): Promise<AuthoringScenario | null> {
    return this.findOneBy({ slug });
  }

  /**
   * The listing, with how many definitions each draft holds — the one number a picker needs
   * to answer "which of these has anything in it". One correlated subquery per row through
   * the tenant-scoped builder, not N requests from the browser (the same pattern, and the
   * same reasoning, as CORE's `findByServerWithCounts`).
   */
  listWithCounts(): Promise<ScenarioWithCount[]> {
    return this.scopedQueryBuilder("scenario")
      .loadRelationCountAndMap("scenario.definitionCount", "scenario.definitions")
      .orderBy("scenario.updatedAt", "DESC")
      .getMany() as Promise<ScenarioWithCount[]>;
  }
}
