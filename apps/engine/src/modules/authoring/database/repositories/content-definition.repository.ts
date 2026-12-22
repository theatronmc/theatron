import { ItemMechanicCatalogRegistry, type ItemPresetSelection } from "engine/modules/core";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type DeepPartial, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { CompositionItemRefRepository } from "./composition-item-ref.repository.ts";
import {
  evaluateGuidedItemRecipe,
  isGuidedItemRecipe,
  type ContentRecipe,
  type CustomItemPageQuery,
} from "@apeyron-engineering/shared-types";
import type { ContentDefinitionReader } from "engine/modules/authoring/ports/authored-content-reads.ts";

export interface GuidedRecipeWriteCheck {
  serverId: string;
  itemKey: string;
  recipes: ContentRecipe[];
  maxStackSize: number;
}

@Injectable()
export class ContentDefinitionRepository
  extends TenantScopedRepository<ContentDefinition>
  implements ContentDefinitionReader
{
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

  findByOriginSourceRef(originSourceRef: string): Promise<ContentDefinition | null> {
    return this.findOneBy({ originSourceRef });
  }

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
      qb.andWhere("definition.body #>> '{dataComponents,minecraft:rarity,value}' = :tier", {
        tier: `minecraft:${query.rarity}`,
      });
    }
    return qb
      .orderBy("definition.updatedAt", "DESC")
      .addOrderBy("definition.id", "ASC")
      .take(query.limit)
      .skip(query.offset)
      .getManyAndCount();
  }

  add(definition: DeepPartial<ContentDefinition>): Promise<ContentDefinition> {
    return this.save(definition);
  }

  async relabel(id: string, label: string): Promise<void> {
    await this.update({ id }, { label });
  }

  replaceAuthoringMetadata(id: string, authoringMetadata: ContentDefinition["authoringMetadata"]): Promise<number> {
    return this.update({ id }, { authoringMetadata } as QueryDeepPartialEntity<ContentDefinition>);
  }

  async archive(id: string): Promise<void> {
    await this.update({ id }, { archivedAt: new Date() });
  }

  async unarchive(id: string): Promise<void> {
    await this.update({ id }, { archivedAt: null });
  }

  async updateSemantic(
    id: string,
    expectedLockVersion: number,
    patch: Pick<Partial<ContentDefinition>, "label" | "body" | "schemaVersion">,
    presetSelection?: ItemPresetSelection,
    recipeCheck?: GuidedRecipeWriteCheck,
  ): Promise<boolean> {
    if (presetSelection || recipeCheck)
      return this.unscoped().manager.transaction(async (manager) => {
        if (presetSelection) await this.extensionSelection.lockSelection(presetSelection, manager);
        if (recipeCheck) {
          const guided = recipeCheck.recipes.find(isGuidedItemRecipe);
          if (guided) {
            const candidates = await this.itemRefs.lockAndListGuidedRecipeCandidatesForServer(
              recipeCheck.serverId,
              manager,
            );
            if (!candidates.some((item) => item.id === id))
              throw new NotFoundException("Item not found on the server.");
            const proposed = candidates.map((item) =>
              item.id === id
                ? { ...item, recipes: recipeCheck.recipes.filter((recipe) => !isGuidedItemRecipe(recipe)) }
                : item,
            );
            const result = evaluateGuidedItemRecipe(
              proposed,
              {
                itemId: id,
                recipe: guided,
                maxStackSize: recipeCheck.maxStackSize,
              },
              recipeCheck.itemKey,
            );
            if (!result.valid)
              throw new BadRequestException({ message: "Check the recipe.", diagnostics: result.diagnostics });
          }
        }
        return this.updateAtLockVersion(id, expectedLockVersion, patch, manager);
      });
    return this.updateAtLockVersion(id, expectedLockVersion, patch);
  }

  async updateAtLockVersion(
    id: string,
    expectedLockVersion: number,
    patch: Partial<ContentDefinition>,
    manager?: EntityManager,
  ): Promise<boolean> {
    const raised = { ...patch, lockVersion: () => '"lock_version" + 1' } as QueryDeepPartialEntity<ContentDefinition>;
    if (!manager) return (await this.update({ id, lockVersion: expectedLockVersion }, raised)) > 0;
    const result = await manager.update(
      ContentDefinition,
      { id, tenantId: this.tenantCtx.requireTenantId(), lockVersion: expectedLockVersion },
      raised,
    );
    return (result.affected ?? 0) > 0;
  }

  findBySourceRef(sourceRef: string, manager?: EntityManager): Promise<ContentDefinition | null> {
    if (!manager) return this.findOneBy({ originSourceRef: sourceRef });
    return manager.findOneBy(ContentDefinition, {
      originSourceRef: sourceRef,
      tenantId: this.tenantCtx.requireTenantId(),
    });
  }
}
