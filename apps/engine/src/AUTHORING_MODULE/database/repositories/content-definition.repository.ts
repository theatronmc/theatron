import { ItemMechanicCatalogRegistry, type ItemPresetSelection } from "../../../CORE_MODULE/services/item-mechanic-catalog.registry.ts";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ContentDefinition } from "../entities/content-definition.entity.ts";
import { CompositionItemRefRepository } from "./composition-item-ref.repository.ts";
import {
  evaluateGuidedItemRecipe,
  isGuidedItemRecipe,
  type ContentRecipe,
  type CustomItemPageQuery,
} from "@apeyron-engineering/shared-types";

export interface GuidedRecipeWriteCheck {
  serverId: string;
  itemKey: string;
  recipes: ContentRecipe[];
  maxStackSize: number;
}

@Injectable()
export class ContentDefinitionRepository extends TenantScopedRepository<ContentDefinition> {
  constructor(
    dataSource: DataSource,
    tenantCtx: TenantContextService,
    private readonly extensionSelection: ItemMechanicCatalogRegistry,
    private readonly itemRefs: CompositionItemRefRepository,
  ) {
    super(dataSource.getRepository(ContentDefinition), tenantCtx);
  }

  findById(id: string): Promise<ContentDefinition | null> {
    return this.findOneBy({ id });
  }

  findByKey(key: string): Promise<ContentDefinition | null> {
    return this.findOneBy({ key });
  }

  /** What the tenant has authored and kept, archived rows apart. */
  countLiveDefinitions(): Promise<number> {
    return this.scopedQueryBuilder("definition").andWhere("definition.archivedAt IS NULL").getCount();
  }

  list(kind?: string): Promise<ContentDefinition[]> {
    return this.find({
      where: kind ? { kind } : undefined,
      order: { updatedAt: "DESC" },
    });
  }

  async listItems(query: CustomItemPageQuery): Promise<[ContentDefinition[], number]> {
    const qb = this.scopedQueryBuilder("definition")
      .andWhere("definition.kind = :kind", { kind: "item" })
      .andWhere("definition.archivedAt IS NULL");
    if (query.search) {
      const search = `%${query.search.replace(/[\\%_]/g, "\\$&")}%`;
      qb.andWhere("(definition.label ILIKE :search OR definition.key ILIKE :search)", { search });
    }
    if (query.origin) {
      qb.andWhere(`definition.platformItemVersionId IS ${query.origin === "redeemed" ? "NOT NULL" : "NULL"}`);
    }
    if (query.rarity) {
      qb.andWhere("definition.body #>> '{dataComponents,minecraft:rarity,value}' = :tier", { tier: `minecraft:${query.rarity}` });
    }
    return qb.orderBy("definition.updatedAt", "DESC")
      .addOrderBy("definition.id", "ASC")
      .take(query.limit).skip(query.offset).getManyAndCount();
  }

  async updateSemantic(
    id: string,
    expectedLockVersion: number,
    patch: Pick<Partial<ContentDefinition>, "label" | "body" | "schemaVersion">,
    presetSelection?: ItemPresetSelection,
    recipeCheck?: GuidedRecipeWriteCheck,
  ): Promise<boolean> {
    if (presetSelection || recipeCheck) return this.unscoped().manager.transaction(async manager => {
      if (presetSelection) await this.extensionSelection.lockSelection(presetSelection, manager);
      if (recipeCheck) {
        const guided = recipeCheck.recipes.find(isGuidedItemRecipe);
        if (guided) {
          const candidates = await this.itemRefs.lockAndListGuidedRecipeCandidatesForServer(
            recipeCheck.serverId,
            manager,
          );
          if (!candidates.some(item => item.id === id))
            throw new NotFoundException("Item not found on the server.");
          const proposed = candidates.map(item => item.id === id
            ? { ...item, recipes: recipeCheck.recipes.filter(recipe => !isGuidedItemRecipe(recipe)) }
            : item);
          const result = evaluateGuidedItemRecipe(proposed, {
            itemId: id,
            recipe: guided,
            maxStackSize: recipeCheck.maxStackSize,
          }, recipeCheck.itemKey);
          if (!result.valid)
            throw new BadRequestException({ message: "Check the recipe.", diagnostics: result.diagnostics });
        }
      }
      const result = await manager.update(ContentDefinition,
        { id, tenantId: this.tenantCtx.requireTenantId(), lockVersion: expectedLockVersion },
        { ...patch, lockVersion: () => '"lock_version" + 1' } as QueryDeepPartialEntity<ContentDefinition>);
      return (result.affected ?? 0) > 0;
    });
    const affected = await this.update(
      { id, lockVersion: expectedLockVersion },
      {
        ...patch,
        lockVersion: () => `"lock_version" + 1`,
      } as QueryDeepPartialEntity<ContentDefinition>,
    );
    return affected > 0;
  }
}
