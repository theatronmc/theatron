import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, IsNull, type EntityManager } from "typeorm";
import {
  CONTENT_KIND,
  npcPlacementIdentity,
  type NpcPageBody,
  type PlacePageBody,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { CompositionComponent } from "../entities/composition-component.entity.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";
import { readNpcPages, readPlacePages, readStoredNpcKeys } from "./flow-book-state.ts";

/** A composition's character pages as the page indexes read them: its NPC pages (Sprint 154c) and place pages (155d). */
@Injectable()
export class CharacterPageRepository extends TenantScopedRepository<CompositionComponent> {
  constructor(data: DataSource, context: TenantContextService) {
    super(data.getRepository(CompositionComponent), context);
  }

  /** The book and the NPC pages, with their rows; a composition that is not this tenant's is not found. */
  async readIndex(
    compositionId: string,
  ): Promise<{ book: CompositionComponent | null; pages: Array<{ row: CompositionComponent; page: NpcPageBody }> }> {
    return this.read(compositionId, async (manager, tenantId) => ({
      book: await manager.findOne(CompositionComponent, {
        where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_BOOK, deletedAt: IsNull() },
      }),
      pages: await readNpcPages(manager, tenantId, compositionId, false),
    }));
  }

  /** The place pages, with their rows; a composition that is not this tenant's is not found. */
  readPlaceIndex(compositionId: string): Promise<Array<{ row: CompositionComponent; page: PlacePageBody }>> {
    return this.read(compositionId, (manager, tenantId) => readPlacePages(manager, tenantId, compositionId, false));
  }

  /** Every key a new NPC could collide with: what the stored rows hold, and every NPC page's character and placements. */
  async npcKeysInUse(compositionId: string): Promise<Set<string>> {
    return this.read(compositionId, async (manager, tenantId) => {
      const stored = await readStoredNpcKeys(manager, tenantId, compositionId);
      const pages = await readNpcPages(manager, tenantId, compositionId, false);
      return new Set([
        ...stored.components,
        ...stored.placements,
        ...pages.flatMap(({ page }) =>
          page.nodes.flatMap((node) => {
            const { key, resourceKey } = node.config as { key?: unknown; resourceKey?: unknown };
            if (node.nodeType === "npc" && typeof key === "string") return [key];
            const rowKey = resourceKey ?? key;
            return node.nodeType === "placement" && typeof rowKey === "string"
              ? [rowKey, npcPlacementIdentity(rowKey, key)]
              : [];
          }),
        ),
      ]);
    });
  }

  private read<T>(compositionId: string, work: (manager: EntityManager, tenantId: string) => Promise<T>): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction("REPEATABLE READ", async (manager) => {
      const composition = await manager.findOne(ServerComposition, { where: { id: compositionId, tenantId } });
      if (!composition) throw new NotFoundException("Composition not found");
      return work(manager, tenantId);
    });
  }
}
