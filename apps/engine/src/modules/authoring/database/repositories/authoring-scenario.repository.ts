import { Injectable } from "@nestjs/common";
import { DataSource, type DeepPartial } from "typeorm";
import { AuthoringScenario } from "engine/modules/authoring/database/entities/authoring-scenario.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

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

  /** Starts a draft, stamped with the current tenant. */
  create(draft: Pick<DeepPartial<AuthoringScenario>, "slug" | "title" | "description">): Promise<AuthoringScenario> {
    return this.save(draft);
  }

  /** Changes the draft's slug, title or description. */
  async edit(id: string, changes: Pick<Partial<AuthoringScenario>, "slug" | "title" | "description">): Promise<void> {
    await this.update({ id }, { ...changes });
  }

  /** Deletes the draft and, through the cascade, its definitions. The number of drafts deleted. */
  remove(id: string): Promise<number> {
    return this.delete({ id });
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
