import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import {
  ITEM_PRESENTATION_LIMITS,
  type ContentRecipe,
  type GuidedItemRecipeCandidate,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { CompositionItemRef } from "../entities/composition-item-ref.entity.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";
import { ContentDefinition } from "../entities/content-definition.entity.ts";
import type { ExtensionResourceCatalogRequest } from "../../../CORE_MODULE/services/extension-resource.registry.ts";
import type { ExtensionResourceOption } from "@apeyron-engineering/shared-types/extensions";

@Injectable()
export class CompositionItemRefRepository extends TenantScopedRepository<CompositionItemRef> {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
  ) {
    super(dataSource.getRepository(CompositionItemRef), tenantCtx);
  }

  async listForServer(serverId: string): Promise<CompositionItemRef[]> {
    await this.requireServer(this.dataSource.manager, serverId);
    return this.scopedQueryBuilder("ref")
      .innerJoin("ref.composition", "composition", "composition.serverId = :serverId", { serverId })
      .innerJoinAndSelect("ref.definition", "definition")
      .orderBy("definition.key", "ASC")
      .getMany();
  }

  async listActiveDefinitionsForServer(
    serverId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<ContentDefinition[]> {
    await this.requireServer(manager, serverId);
    return this.activeItemQuery(manager, serverId).orderBy("definition.key", "ASC").getMany();
  }

  async listGuidedRecipeCandidatesForServer(serverId: string): Promise<GuidedItemRecipeCandidate[]> {
    return (await this.listActiveDefinitionsForServer(serverId)).map(toGuidedRecipeCandidate);
  }

  /** Serialize guided recipe saves for one Working Draft before comparing its current Item set. */
  async lockAndListActiveDefinitionsForServer(serverId: string, manager: EntityManager): Promise<ContentDefinition[]> {
    await this.ensureAndLock(manager, serverId);
    return this.activeItemQuery(manager, serverId)
      .orderBy("definition.id", "ASC")
      .setLock("pessimistic_read", undefined, ["definition", "ref"])
      .getMany();
  }

  async lockAndListGuidedRecipeCandidatesForServer(
    serverId: string,
    manager: EntityManager,
  ): Promise<GuidedItemRecipeCandidate[]> {
    return (await this.lockAndListActiveDefinitionsForServer(serverId, manager)).map(toGuidedRecipeCandidate);
  }

  async assertServerOwnership(serverId: string): Promise<void> {
    await this.requireServer(this.dataSource.manager, serverId);
  }

  async add(serverId: string, definitionId: string): Promise<CompositionItemRef> {
    return this.dataSource.transaction(async (manager) => {
      const composition = await this.ensureAndLock(manager, serverId);
      const tenantId = this.tenantCtx.requireTenantId();
      const definition = await manager.findOne(ContentDefinition, {
        where: { id: definitionId, tenantId },
        lock: { mode: "pessimistic_read" },
      });
      if (!definition || definition.kind !== "item") throw new NotFoundException("Item not found");
      if (definition.archivedAt) throw new BadRequestException("Restore the item before adding it to the server.");
      const existing = await manager.findOneBy(CompositionItemRef, {
        tenantId,
        compositionId: composition.id,
        definitionId,
      });
      const ref = existing ?? (await this.insertInTransaction(manager, composition.id, definitionId));
      return { ...ref, definition };
    });
  }

  async extensionCatalog(serverId: string, query: ExtensionResourceCatalogRequest): Promise<ExtensionResourceOption[]> {
    const qb = this.activeItemQuery(this.dataSource.manager, serverId)
      .select("definition.key", "key")
      .addSelect("definition.label", "label");
    if (query.keys) {
      if (!query.keys.length) return [];
      qb.andWhere("definition.key IN (:...keys)", { keys: query.keys });
    }
    if (query.after) qb.andWhere('definition.key COLLATE "C" > :after COLLATE "C"', { after: query.after });
    if (query.search)
      qb.andWhere("(definition.key ILIKE :search OR definition.label ILIKE :search)", {
        search: `%${query.search.replace(/[\\%_]/g, "\\$&")}%`,
      });
    return qb.orderBy('definition.key COLLATE "C"', "ASC").limit(query.limit).getRawMany<ExtensionResourceOption>();
  }

  /** Same assembly-before-definition lock order as inclusion edits and publication. */
  async freezeExtensionItems(serverId: string, keys: string[], manager: EntityManager): Promise<ContentDefinition[]> {
    if (!keys.length) return [];
    const tenantId = this.tenantCtx.requireTenantId();
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId, serverId },
      lock: { mode: "pessimistic_read" },
    });
    if (!composition) return [];
    return this.activeItemQuery(manager, serverId)
      .andWhere("definition.key IN (:...keys)", { keys })
      .orderBy("definition.id", "ASC")
      .setLock("pessimistic_read", undefined, ["definition", "ref"])
      .getMany();
  }

  private activeItemQuery(manager: EntityManager, serverId: string) {
    const tenantId = this.tenantCtx.requireTenantId();
    return manager
      .createQueryBuilder(ContentDefinition, "definition")
      .innerJoin(CompositionItemRef, "ref", "ref.definitionId = definition.id AND ref.tenantId = definition.tenantId")
      .innerJoin(
        ServerComposition,
        "composition",
        "composition.id = ref.compositionId AND composition.tenantId = ref.tenantId",
      )
      .where("definition.tenantId = :tenantId AND composition.serverId = :serverId", { tenantId, serverId })
      .andWhere("definition.kind = :kind AND definition.archivedAt IS NULL", { kind: "item" });
  }

  async remove(serverId: string, definitionId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await this.requireServer(manager, serverId);
      const tenantId = this.tenantCtx.requireTenantId();
      const composition = await manager.findOne(ServerComposition, {
        where: { tenantId, serverId },
        lock: { mode: "pessimistic_write" },
      });
      if (!composition) throw new NotFoundException("Item link not found");
      const result = await manager.delete(CompositionItemRef, {
        tenantId,
        compositionId: composition.id,
        definitionId,
      });
      if (!result.affected) throw new NotFoundException("Item link not found");
    });
  }

  /** Shared with atomic create+bind. Lock assembly before touching definitions, like publication. */
  async ensureAndLock(manager: EntityManager, serverId: string): Promise<ServerComposition> {
    const tenantId = this.tenantCtx.requireTenantId();
    await this.requireServer(manager, serverId);
    await manager
      .createQueryBuilder()
      .insert()
      .into(ServerComposition)
      .values({ tenantId, serverId })
      .orIgnore()
      .execute();
    const composition = await manager.findOne(ServerComposition, {
      where: { tenantId, serverId },
      lock: { mode: "pessimistic_write" },
    });
    if (!composition) throw new NotFoundException("Server not found");
    return composition;
  }

  async insertInTransaction(
    manager: EntityManager,
    compositionId: string,
    definitionId: string,
  ): Promise<CompositionItemRef> {
    const tenantId = this.tenantCtx.requireTenantId();
    const count = await manager.countBy(CompositionItemRef, { tenantId, compositionId });
    if (count >= ITEM_PRESENTATION_LIMITS.items)
      throw new BadRequestException(`A server can hold at most ${ITEM_PRESENTATION_LIMITS.items} custom items.`);
    return manager.save(CompositionItemRef, { tenantId, compositionId, definitionId });
  }

  private async requireServer(manager: EntityManager, serverId: string): Promise<void> {
    const rows = await manager.query<Array<{ id: string }>>(`SELECT id FROM servers WHERE tenant_id = $1 AND id = $2`, [
      this.tenantCtx.requireTenantId(),
      serverId,
    ]);
    if (!rows.length) throw new NotFoundException("Server not found");
  }
}

function toGuidedRecipeCandidate(definition: ContentDefinition): GuidedItemRecipeCandidate {
  const body = definition.body as { carrier?: { material?: unknown }; recipes?: unknown };
  return {
    id: definition.id,
    key: definition.key,
    label: definition.label,
    carrierMaterial: typeof body.carrier?.material === "string" ? body.carrier.material : "",
    recipes: Array.isArray(body.recipes) ? (body.recipes as ContentRecipe[]) : [],
  };
}
