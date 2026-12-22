import { Injectable } from "@nestjs/common";
import { DataSource, type DeepPartial } from "typeorm";
import { AuthoringScenario } from "engine/modules/authoring/database/entities/authoring-scenario.entity.ts";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";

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

  create(draft: Pick<DeepPartial<AuthoringScenario>, "slug" | "title" | "description">): Promise<AuthoringScenario> {
    return this.save(draft);
  }

  async edit(id: string, changes: Pick<Partial<AuthoringScenario>, "slug" | "title" | "description">): Promise<void> {
    await this.update({ id }, { ...changes });
  }

  remove(id: string): Promise<number> {
    return this.delete({ id });
  }

  listWithCounts(): Promise<ScenarioWithCount[]> {
    return this.scopedQueryBuilder("scenario")
      .loadRelationCountAndMap("scenario.definitionCount", "scenario.definitions")
      .orderBy("scenario.updatedAt", "DESC")
      .getMany() as Promise<ScenarioWithCount[]>;
  }
}
