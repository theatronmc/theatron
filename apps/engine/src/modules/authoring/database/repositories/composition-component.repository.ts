import { Injectable } from "@nestjs/common";
import { DataSource, In, type DeepPartial, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import type {
  CompositionComponentPageInput,
  CompositionComponentPages,
} from "engine/modules/authoring/ports/authored-content-reads.ts";

@Injectable()
export class CompositionComponentRepository
  extends TenantScopedRepository<CompositionComponent>
  implements CompositionComponentPages
{
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(CompositionComponent), tenantCtx);
  }

  findById(id: string, withDeleted = false): Promise<CompositionComponent | null> {
    return this.findOne({ where: { id }, withDeleted });
  }

  findByComposition(compositionId: string, withDeleted = false, kind?: string): Promise<CompositionComponent[]> {
    return this.find({
      where: { compositionId, ...(kind ? { kind } : {}) },
      withDeleted,
      order: { updatedAt: "DESC" },
    });
  }

  async findPageByComposition(
    input: CompositionComponentPageInput,
    manager?: EntityManager,
  ): Promise<CompositionComponent[]> {
    const scoped = manager
      ? manager.createQueryBuilder(CompositionComponent, "component").where("component.tenantId = :tenantId", {
          tenantId: this.tenantCtx.requireTenantId(),
        })
      : this.scopedQueryBuilder("component");
    const query = scoped
      .andWhere("component.compositionId = :compositionId", {
        compositionId: input.compositionId,
      })
      .andWhere("component.kind IN (:...kinds)", { kinds: Array.isArray(input.kind) ? input.kind : [input.kind] })
      .andWhere("component.deletedAt IS NULL")
      .orderBy("LOWER(component.label)", "ASC")
      .addOrderBy("component.id", "ASC")
      .take(input.limit + 1);

    if (input.search) {
      const escaped = input.search.replace(/[\\%_]/g, "\\$&");
      query.andWhere(
        "(LOWER(component.label) LIKE :search ESCAPE '\\' OR LOWER(component.key) LIKE :search ESCAPE '\\')",
        {
          search: `%${escaped.toLowerCase()}%`,
        },
      );
    }

    if (input.keyPrefix) {
      query.andWhere("component.key LIKE :keyPrefix", {
        keyPrefix: `${input.keyPrefix}%`,
      });
    }

    if (input.type)
      query.andWhere("component.body ->> 'type' = :variableType", {
        variableType: input.type,
      });

    if (input.after) {
      query.andWhere(
        "(LOWER(component.label) > :afterLabel OR (LOWER(component.label) = :afterLabel AND component.id > :afterId))",
        {
          afterLabel: input.after.label,
          afterId: input.after.id,
        },
      );
    }

    return query.getMany();
  }

  async findExtensionResourceChoices(
    compositionId: string,
    kind: string,
    input: { search?: string; after?: string; keys?: readonly string[]; limit: number; type?: string },
  ): Promise<Array<{ key: string; label: string }>> {
    const query = this.scopedQueryBuilder("component")
      .select("component.key", "key")
      .addSelect("component.label", "label")
      .andWhere("component.compositionId = :compositionId AND component.kind = :kind AND component.deletedAt IS NULL", {
        compositionId,
        kind,
      })
      .orderBy('component.key COLLATE "C"', "ASC")
      .limit(input.limit);
    if (input.after) query.andWhere('component.key COLLATE "C" > :after', { after: input.after });
    if (input.type) query.andWhere("component.body ->> 'type' = :resourceType", { resourceType: input.type });
    if (input.keys) query.andWhere("component.key IN (:...keys)", { keys: input.keys });
    if (input.search) {
      const escaped = input.search.replace(/[\\%_]/g, "\\$&");
      query.andWhere("(component.label ILIKE :search ESCAPE '\\' OR component.key ILIKE :search ESCAPE '\\')", {
        search: `%${escaped}%`,
      });
    }
    return query.getRawMany<{ key: string; label: string }>();
  }

  findByCompositionKey(compositionId: string, key: string, withDeleted = false): Promise<CompositionComponent | null> {
    return this.findOne({ where: { compositionId, key }, withDeleted });
  }

  findByCompositionKeys(compositionId: string, keys: string[]): Promise<CompositionComponent[]> {
    if (keys.length === 0) return Promise.resolve([]);
    return this.find({
      where: { compositionId, key: In(keys) },
      order: { label: "ASC" },
    });
  }

  /** Adds a component to its composition, stamped with the current tenant. */
  add(component: DeepPartial<CompositionComponent>): Promise<CompositionComponent> {
    return this.save(component);
  }

  /** Renames the component without touching its body or its lock version. */
  async relabel(id: string, label: string): Promise<void> {
    await this.update({ id }, { label });
  }

  /** Replaces the authoring metadata. The number of rows changed, 0 when the component is missing. */
  replaceAuthoringMetadata(id: string, authoringMetadata: CompositionComponent["authoringMetadata"]): Promise<number> {
    return this.update({ id }, { authoringMetadata } as QueryDeepPartialEntity<CompositionComponent>);
  }

  /** Hides the component. Its row stays, and {@link restore} brings it back. */
  async softDeleteById(id: string): Promise<void> {
    await this.softDelete({ id });
  }

  /** Brings back a component that {@link softDeleteById} hid. */
  async restore(id: string): Promise<void> {
    await this.update({ id }, { deletedAt: null });
  }

  async updateSemantic(
    id: string,
    expectedLockVersion: number,
    patch: Pick<Partial<CompositionComponent>, "label" | "body" | "schemaVersion">,
  ): Promise<boolean> {
    const affected = await this.update({ id, lockVersion: expectedLockVersion }, {
      ...patch,
      lockVersion: () => `"lock_version" + 1`,
    } as QueryDeepPartialEntity<CompositionComponent>);
    return affected > 0;
  }
}
