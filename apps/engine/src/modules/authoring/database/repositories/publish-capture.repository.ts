import { CompositionItemRef } from "engine/modules/authoring/database/entities/composition-item-ref.entity.ts";
import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, IsNull } from "typeorm";
import { TenantContextService } from "engine/modules/tenancy";
import { CONTENT_KIND } from "@apeyron-engineering/shared-types";
import { ServerComposition } from "engine/modules/authoring/database/entities/server-composition.entity.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { CompositionScenarioRef } from "engine/modules/authoring/database/entities/composition-scenario-ref.entity.ts";

export interface PublishCaptureRows {
  composition: ServerComposition;
  components: CompositionComponent[];
  placements: Placement[];
  definitions: ContentDefinition[];
  scenarioRefs: CompositionScenarioRef[];
  itemRefs: CompositionItemRef[];
}

/** What capture reads of a component row: a stored one, or one an NPC page projects (Sprint 154b). */
export type CaptureComponent = Pick<CompositionComponent, "kind" | "key" | "label" | "schemaVersion" | "body">;
/** What capture reads of a placement row: a stored one, or one an NPC page projects. */
export type CapturePlacement = Pick<Placement, "kind" | "key" | "label" | "schemaVersion" | "body" | "definitionId">;

export type PublishDefinitionDependencyRows = Pick<PublishCaptureRows, "components" | "placements" | "definitions">;
export type PublishDefinitionDependencyResolver = (rows: PublishDefinitionDependencyRows) => Set<string>;

@Injectable()
export class PublishCaptureRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantCtx: TenantContextService,
  ) {}

  async captureRows(
    compositionId: string,
    resolveDefinitionDependencies?: PublishDefinitionDependencyResolver,
  ): Promise<PublishCaptureRows> {
    return this.dataSource.transaction("REPEATABLE READ", (manager) =>
      this.captureRowsInTransaction(manager, compositionId, resolveDefinitionDependencies),
    );
  }

  /** Reuses an owning transaction after it has frozen the authoring rows for publication CAS. */
  async captureRowsInTransaction(
    manager: EntityManager,
    compositionId: string,
    resolveDefinitionDependencies?: PublishDefinitionDependencyResolver,
  ): Promise<PublishCaptureRows> {
    const tenantId = this.tenantCtx.requireTenantId();
    const composition = await manager.findOne(ServerComposition, {
      where: { id: compositionId, tenantId },
      lock: { mode: "pessimistic_read" },
    });
    if (!composition) throw new NotFoundException("Composition not found");

    const components = (
      await manager.find(CompositionComponent, {
        where: { compositionId, tenantId, deletedAt: IsNull() },
        order: { kind: "ASC", key: "ASC" },
      })
    ).filter((row) => row.kind !== CONTENT_KIND.QUEST);
    const placements = await manager.find(Placement, {
      where: { compositionId, tenantId, deletedAt: IsNull() },
      order: { kind: "ASC", key: "ASC" },
    });
    const scenarioRefs = await manager.find(CompositionScenarioRef, {
      where: { compositionId, tenantId },
      relations: { scenarioVersion: true },
      order: { scenarioVersion: { contentHash: "ASC", version: "ASC" } },
    });
    const itemRefs = await manager.find(CompositionItemRef, {
      where: { compositionId, tenantId },
      order: { definitionId: "ASC" },
    });
    const definitionIds = new Set([
      ...placements.map((placement) => placement.definitionId).filter(isString),
      ...itemRefs.map((ref) => ref.definitionId),
    ]);
    const definitionsById = new Map<string, ContentDefinition>();
    const definitionsByKey = new Map<string, ContentDefinition>();
    const attemptedKeys = new Set<string>();
    let pendingIds = [...definitionIds];
    let pendingKeys = resolveDefinitionDependencies
      ? [...resolveDefinitionDependencies({ components, placements, definitions: [] })]
      : [];
    while (pendingIds.length > 0 || pendingKeys.length > 0) {
      pendingKeys.forEach((key) => attemptedKeys.add(key));
      const loaded = await manager.find(ContentDefinition, {
        where: [...pendingIds.map((id) => ({ id, tenantId })), ...pendingKeys.map((key) => ({ key, tenantId }))],
        order: { kind: "ASC", key: "ASC" },
      });
      pendingIds = [];
      pendingKeys = [];
      for (const definition of loaded) {
        if (definitionsById.has(definition.id)) continue;
        definitionsById.set(definition.id, definition);
        definitionsByKey.set(definition.key, definition);
      }
      if (!resolveDefinitionDependencies) continue;
      const requiredKeys = resolveDefinitionDependencies({
        components,
        placements,
        definitions: [...definitionsById.values()],
      });
      pendingKeys = [...requiredKeys].filter((key) => !definitionsByKey.has(key) && !attemptedKeys.has(key));
    }
    const definitions = [...definitionsById.values()].sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key),
    );

    return {
      composition,
      components,
      placements,
      definitions,
      scenarioRefs,
      itemRefs,
    };
  }
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
