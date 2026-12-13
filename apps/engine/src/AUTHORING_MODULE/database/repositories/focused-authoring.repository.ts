import { SavedVariableUsageRepository } from "./saved-variable-usage.repository.ts";
import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, In, IsNull, Like } from "typeorm";
import {
  CONTENT_KIND,
  npcDefinitionNode,
  projectPlaceNodes,
  type FlowVariableUsage,
  type NpcPageBody,
  type PlacePageBody,
  populationSubject,
  regionRuntimeKey,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { CompositionComponent } from "../entities/composition-component.entity.ts";
import { Placement } from "../entities/placement.entity.ts";
import { FLOW_BOOK_KEY, readNpcPages, readPlacePages } from "./flow-book-state.ts";
import { populationBindingIssue } from "../../domain/region-population.ts";
import { ServerComposition } from "../entities/server-composition.entity.ts";
import {
  CompositionComponentRepository,
  type CompositionComponentPageInput,
} from "./composition-component.repository.ts";

const WORLD_POINT_KIND = "world-point";

/** A place as a focused read lists it (Sprint 155d): a stored row, or the row a place page stands for. */
export interface PlaceEntry {
  key: string;
  label: string;
  body: Record<string, unknown>;
  /** The row a revision and a compatibility check read: the placement, or the place page's row. */
  source: Placement | CompositionComponent;
}

export interface ConversationProjectionRows {
  composition: ServerComposition;
  conversation: CompositionComponent;
  destinations: PlaceEntry[];
  storyResources: CompositionComponent[];
}

export interface ConversationContextProjectionRows {
  composition: ServerComposition;
  destinations: PlaceEntry[];
  storyResources: CompositionComponent[];
}

export type NpcProfileFocusRows =
  | {
      kind: "page";
      subjectNodeId: string;
      page: CompositionComponent;
      book: CompositionComponent;
    }
  | {
      kind: "population";
      region: Placement;
      moduleId: string;
      inhabitantIndex: number;
      /** The population page owning the module's crowd (Sprint 154e-3b), when there is one. */
      page: CompositionComponent | null;
      /** The Flow Book the sheet adds the population's page to, while no page owns the crowd. */
      book: CompositionComponent | null;
    }
  | null;

export interface NpcProfileProjectionRows {
  composition: ServerComposition;
  /** The composition's NPC pages (Sprint 154d): every NPC the character sheet edits. */
  npcPages: Array<{ row: CompositionComponent; page: NpcPageBody }>;
  /** The world's stored Regions: the population roster's and focus's, until the sheet edits Region pages (155d-2). */
  regions: Placement[];
  /** The world's Region pages that stand on the map (Sprint 155d), patrolled as the stored ones are. */
  pageRegions: PlaceEntry[];
  patrolPoints: PlaceEntry[];
  focus: NpcProfileFocusRows;
}

export interface ScopedFlowProjectionRows {
  composition: ServerComposition;
  focus: Placement;
  conversations: CompositionComponent[];
  destinations: PlaceEntry[];
  storyResources: CompositionComponent[];
}

export interface FlowBookContentsRows {
  composition: ServerComposition;
  book: CompositionComponent | null;
  pages: CompositionComponent[];
  storyResources: CompositionComponent[];
}

export interface FlowBookProjectionRows extends FlowBookContentsRows {
  page: CompositionComponent | null;
}

export interface FlowBookNavigationRows {
  composition: ServerComposition;
  book: CompositionComponent | null;
}

export interface FlowVariableDetailRows {
  variable: CompositionComponent;
  book: CompositionComponent | null;
  pages: CompositionComponent[];
  storyResources: CompositionComponent[];
  outsideVariableUsages: FlowVariableUsage[];
}

export interface FlowVariableCatalogRows {
  composition: ServerComposition;
  variables: CompositionComponent[];
}

/**
 * Why a dialogue has no `conversation:<id>` row: moved onto an NPC page (Sprint 154d), where its
 * author now edits it — the 404 names the page, so the dialogue screen can send them there — or gone.
 */
async function conversationElsewhere(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  conversationId: string,
): Promise<NotFoundException> {
  for (const { page } of await readNpcPages(manager, tenantId, compositionId, false)) {
    const dialogue = page.nodes.find((node) =>
      node.nodeType === "dialogue" && (node.config.conversation as { id?: unknown } | undefined)?.id === conversationId);
    if (dialogue) {
      return new NotFoundException({
        message: "The dialogue is on an NPC page.",
        code: "authoring.conversation.on-npc-page",
        pageId: page.pageId,
        nodeId: dialogue.id,
      });
    }
  }
  return new NotFoundException("Conversation not found");
}

@Injectable()
export class FocusedAuthoringRepository extends TenantScopedRepository<ServerComposition> {
  constructor(
    private readonly dataSource: DataSource,
    tenantCtx: TenantContextService,
    private readonly components: CompositionComponentRepository,
    private readonly savedVariableUsages: SavedVariableUsageRepository,
  ) {
    super(dataSource.getRepository(ServerComposition), tenantCtx);
  }

  readConversationContext(
    compositionId: string,
    worldKey: string,
  ): Promise<ConversationContextProjectionRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const destinations = await worldPlaces(
          manager,
          tenantId,
          compositionId,
          WORLD_POINT_KIND,
          worldKey,
          await readPlacePages(manager, tenantId, compositionId, false),
        );
        const storyResources = await manager.find(CompositionComponent, {
          where: {
            tenantId,
            compositionId,
            kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
            deletedAt: IsNull(),
          },
          order: { key: "ASC" },
        });
        return { composition, destinations, storyResources };
      },
    );
  }

  readConversation(
    compositionId: string,
    conversationId: string,
  ): Promise<ConversationProjectionRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const conversation = await manager.findOne(CompositionComponent, {
          where: {
            tenantId,
            compositionId,
            kind: CONTENT_KIND.GLOBAL_FLOW,
            key: `conversation:${conversationId}`,
            deletedAt: IsNull(),
          },
        });
        if (!conversation)
          throw await conversationElsewhere(manager, tenantId, compositionId, conversationId);
        const destinations = await worldPlaces(
          manager,
          tenantId,
          compositionId,
          WORLD_POINT_KIND,
          null,
          await readPlacePages(manager, tenantId, compositionId, false),
        );
        const storyResources = await manager.find(CompositionComponent, {
          where: {
            tenantId,
            compositionId,
            kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
            deletedAt: IsNull(),
          },
          order: { key: "ASC" },
        });
        return {
          composition,
          conversation,
          destinations,
          storyResources,
        };
      },
    );
  }

  readNpcProfile(
    compositionId: string,
    worldKey: string,
    resourceKey?: string,
  ): Promise<NpcProfileProjectionRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const npcPages = await readNpcPages(manager, tenantId, compositionId, false);
        const regions = await worldPlacements(
          manager,
          tenantId,
          compositionId,
          CONTENT_KIND.REGION,
          worldKey,
        );
        const placePages = await readPlacePages(manager, tenantId, compositionId, false);
        const pageRegions = placePageEntries(placePages, CONTENT_KIND.REGION, worldKey);
        const patrolPoints = await worldPlaces(
          manager,
          tenantId,
          compositionId,
          WORLD_POINT_KIND,
          worldKey,
          placePages,
        );
        const focus = resourceKey
          ? await resolveNpcProfileFocus(
              manager,
              tenantId,
              compositionId,
              npcPages,
              regions,
              resourceKey,
            )
          : null;
        if (resourceKey && !focus)
          throw new NotFoundException("NPC profile not found");
        return {
          composition,
          npcPages,
          regions,
          pageRegions,
          patrolPoints,
          focus,
        };
      },
    );
  }

  readScopedFlow(
    compositionId: string,
    ownerHandle: string,
    worldKey: string,
  ): Promise<ScopedFlowProjectionRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const focus = await findFlowOwner(manager, tenantId, compositionId, ownerHandle);
        const placePages = await readPlacePages(manager, tenantId, compositionId, false);
        if (!focus) throw flowOwnerElsewhere(placePages, ownerHandle);
        const conversations = await manager.find(CompositionComponent, {
          where: {
            compositionId,
            tenantId,
            kind: CONTENT_KIND.GLOBAL_FLOW,
            key: Like("conversation:%"),
            deletedAt: IsNull(),
          },
          order: { key: "ASC" },
        });
        const destinations = await worldPlaces(
          manager,
          tenantId,
          compositionId,
          WORLD_POINT_KIND,
          worldKey,
          placePages,
        );
        const storyResources = await manager.find(CompositionComponent, {
          where: {
            tenantId,
            compositionId,
            kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
            deletedAt: IsNull(),
          },
          order: { key: "ASC" },
        });
        return {
          composition,
          focus,
          conversations,
          destinations,
          storyResources,
        };
      },
    );
  }

  readFlowBook(
    compositionId: string,
    requestedPageId?: string,
  ): Promise<FlowBookProjectionRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const { book, pages, storyResources } = await flowBookContents(manager, tenantId, compositionId);
        const pageEntries =
          book && Array.isArray(book.body.pages) ? book.body.pages : [];
        // No page asked for, no page opened. The Flow Book used to answer with its first page, so the
        // editor opened on whatever sorted first and treated it as the page the author had chosen.
        const selectedPageId = requestedPageId;
        if (
          requestedPageId &&
          !pageEntries.some((entry) => flowPageId(entry) === requestedPageId)
        ) {
          throw new NotFoundException("Flow Page not found");
        }
        const page = selectedPageId
          ? pages.find((row) => row.key === `flow-page:${selectedPageId}`) ?? null
          : null;
        if (selectedPageId && !page)
          throw new NotFoundException("Flow Page not found");
        return { composition, book, page, pages, storyResources };
      },
    );
  }

  /** The whole Flow Book — the book, every page and the Story resources — as chapter export reads it. */
  readFlowBookContents(compositionId: string): Promise<FlowBookContentsRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => ({
        composition,
        ...(await flowBookContents(manager, tenantId, compositionId)),
      }),
    );
  }

  readFlowBookNavigation(
    compositionId: string,
  ): Promise<FlowBookNavigationRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition, tenantId) => {
        const book = await manager.findOne(CompositionComponent, {
          where: {
            compositionId,
            tenantId,
            kind: CONTENT_KIND.FLOW_BOOK,
            key: "server:flow-book",
            deletedAt: IsNull(),
          },
        });
        return { composition, book };
      },
    );
  }

  readFlowVariableCatalog(
    compositionId: string,
    variablePage: CompositionComponentPageInput,
  ): Promise<FlowVariableCatalogRows> {
    return this.readInComposition(
      compositionId,
      async (manager, composition) => ({
        composition,
        variables: await this.components.findPageByComposition(
          variablePage,
          manager,
        ),
      }),
    );
  }

  async readFlowVariable(variableId: string): Promise<FlowVariableDetailRows> {
    const tenantId = this.tenantCtx.requireTenantId();
    const variable = await this.components.findById(variableId);
    if (
      !variable ||
      variable.tenantId !== tenantId ||
      (variable.kind !== CONTENT_KIND.VARIABLE && variable.kind !== CONTENT_KIND.EXTERNAL_VALUE)
    ) {
      throw new NotFoundException("Variable not found");
    }
    return this.readInComposition(
      variable.compositionId,
      async (manager, composition, scopedTenantId) => {
        const current = await manager.findOne(CompositionComponent, {
          where: {
            id: variableId,
            compositionId: composition.id,
            tenantId: scopedTenantId,
            kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
            deletedAt: IsNull(),
          },
        });
        if (!current) throw new NotFoundException("Variable not found");
        const book = await manager.findOne(CompositionComponent, {
          where: {
            compositionId: composition.id,
            tenantId: scopedTenantId,
            kind: CONTENT_KIND.FLOW_BOOK,
            key: "server:flow-book",
            deletedAt: IsNull(),
          },
        });
        const pages = await manager.find(CompositionComponent, {
          where: {
            compositionId: composition.id,
            tenantId: scopedTenantId,
            kind: CONTENT_KIND.FLOW_PAGE,
            deletedAt: IsNull(),
          },
        });
        const storyResources = await manager.find(CompositionComponent, {
          where: {
            compositionId: composition.id,
            tenantId: scopedTenantId,
            kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
            deletedAt: IsNull(),
          },
        });
        const outsideVariableUsages =
          await this.savedVariableUsages.outsideBook(composition.id, manager);
        return {
          variable: current,
          book,
          pages,
          storyResources,
          outsideVariableUsages,
        };
      },
    );
  }

  private readInComposition<T>(
    compositionId: string,
    read: (
      manager: EntityManager,
      composition: ServerComposition,
      tenantId: string,
    ) => Promise<T>,
  ): Promise<T> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.dataSource.transaction("REPEATABLE READ", async (manager) => {
      const composition = await manager.findOne(ServerComposition, {
        where: { id: compositionId, tenantId },
        lock: { mode: "pessimistic_read" },
      });
      if (!composition) throw new NotFoundException("Composition not found");
      this.assertOwnership(composition.tenantId);
      return read(manager, composition, tenantId);
    });
  }
}

async function flowBookContents(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
): Promise<Omit<FlowBookContentsRows, "composition">> {
  const book = await manager.findOne(CompositionComponent, {
    where: { compositionId, tenantId, kind: CONTENT_KIND.FLOW_BOOK, key: FLOW_BOOK_KEY, deletedAt: IsNull() },
  });
  const pages = await manager.find(CompositionComponent, {
    where: { compositionId, tenantId, kind: CONTENT_KIND.FLOW_PAGE, deletedAt: IsNull() },
  });
  const storyResources = await manager.find(CompositionComponent, {
    where: { compositionId, tenantId, kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]), deletedAt: IsNull() },
  });
  return { book, pages, storyResources };
}

async function resolveNpcProfileFocus(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  npcPages: Array<{ row: CompositionComponent; page: NpcPageBody }>,
  regions: Placement[],
  resourceKey: string,
): Promise<NpcProfileFocusRows> {
  const flowBook = () => manager.findOne(CompositionComponent, {
    where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_BOOK, deletedAt: IsNull() },
  });
  if (resourceKey.startsWith("page:") || resourceKey.startsWith("node:")) {
    const selector = resourceKey.slice(5);
    const found = resourceKey.startsWith("node:")
      ? npcPages.find(({ page }) => npcDefinitionNode(page, selector))
      : npcPages.find(({ page }) => page.pageId === selector);
    if (!found) return null;
    const subject = npcDefinitionNode(found.page, resourceKey.startsWith("node:") ? selector : undefined);
    if (!subject) return null;
    const book = await flowBook();
    return book ? { kind: "page", subjectNodeId: subject.id, page: found.row, book } : null;
  }

  const [moduleId, rawIndex] = resourceKey.split("#");
  const inhabitantIndex = Number(rawIndex);
  if (
    !moduleId ||
    !Number.isSafeInteger(inhabitantIndex) ||
    inhabitantIndex < 0
  )
    return null;
  const region = regions.find((row) =>
    populationModule(row, moduleId, inhabitantIndex),
  );
  if (!region) return null;
  // The page owning the module's crowd, when its binding is one capture honours: the sheet then edits
  // the inhabitant on it. Without one, the sheet's first save adds the page to the Flow Book.
  const binding = { region: regionRuntimeKey(region), module: moduleId };
  const owner = populationBindingIssue(binding, regions) ? undefined : npcPages.find(({ page }) => populationSubject(page, binding));
  return { kind: "population", region, moduleId, inhabitantIndex, page: owner?.row ?? null, book: owner ? null : await flowBook() };
}

async function findFlowOwner(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  ownerHandle: string,
): Promise<Placement | null> {
  const directWhere = [
    { tenantId, compositionId, key: ownerHandle, deletedAt: IsNull() },
    ...(isUuid(ownerHandle)
      ? [{ tenantId, compositionId, id: ownerHandle, deletedAt: IsNull() }]
      : []),
  ];
  const direct = await manager.findOne(Placement, { where: directWhere });
  if (direct && supportedFlowOwner(direct)) return direct;
  return manager
    .getRepository(Placement)
    .createQueryBuilder("placement")
    .where("placement.compositionId = :compositionId", { compositionId })
    .andWhere("placement.tenantId = :tenantId", { tenantId })
    .andWhere("placement.deletedAt IS NULL")
    .andWhere(
      "((placement.kind = 'world-point' AND placement.authoringMetadata ->> 'markerId' = :ownerHandle) OR " +
        "(placement.kind = 'region' AND placement.authoringMetadata ->> 'zoneId' = :ownerHandle))",
      { ownerHandle },
    )
    .getOne();
}

/** A scoped flow's owner: a Region, a point or a spawn. A page NPC's interaction lives on its page (Sprint 154d). */
function supportedFlowOwner(row: Placement): boolean {
  return (
    row.kind === CONTENT_KIND.REGION ||
    (row.kind === WORLD_POINT_KIND &&
      (row.body.kind === "poi" || row.body.kind === "spawn"))
  );
}

/**
 * Why a scoped flow's owner has no row: it is a place page (Sprint 155d), whose triggers are its
 * flow — the 404 names the page, as a dialogue's on an NPC page does — or it is none. A page answers
 * to `page:<pageId>`, its key and its row key, as its row did.
 */
function flowOwnerElsewhere(placePages: ReadonlyArray<{ page: PlacePageBody }>, ownerHandle: string): NotFoundException {
  for (const { page } of placePages) {
    const subjects = page.nodes.filter((node) => ["region", "point", "spawn"].includes(node.nodeType));
    if (subjects.some((node) => [`page:${page.pageId}`, `node:${node.id}`, node.config.key, node.config.resourceKey].includes(ownerHandle))) {
      return new NotFoundException({
        message: "The Flow is on the place's page.",
        code: "authoring.scoped-flow.on-place-page",
        pageId: page.pageId,
      });
    }
  }
  return new NotFoundException("Flow owner not found");
}

/**
 * A world's places of `kind` — every world's when `worldKey` is null — by key: the stored rows, and
 * the rows the place pages stand for (Sprint 155d).
 */
async function worldPlaces(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  kind: string,
  worldKey: string | null,
  placePages: ReadonlyArray<{ row: CompositionComponent; page: PlacePageBody }>,
): Promise<PlaceEntry[]> {
  const rows = worldKey === null
    ? await manager.find(Placement, { where: { tenantId, compositionId, kind, deletedAt: IsNull() } })
    : await worldPlacements(manager, tenantId, compositionId, kind, worldKey);
  return [
    ...rows.map((row) => ({ key: row.key, label: row.label, body: row.body, source: row })),
    ...placePageEntries(placePages, kind, worldKey),
  ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The rows place pages stand for, of `kind` and in `worldKey` (every world's when null), each by its
 * page's own projection. A Region "Senza area" stands for none.
 */
function placePageEntries(
  placePages: ReadonlyArray<{ row: CompositionComponent; page: PlacePageBody }>,
  kind: string,
  worldKey: string | null,
): PlaceEntry[] {
  return placePages.flatMap(({ row, page }) => {
    const projection = projectPlaceNodes([page]);
    if (!projection.ok) return [];
    return projection.rows
      .filter((place) => place.kind === kind && (worldKey === null || placeWorld(place.body) === worldKey))
      .map((place) => ({ key: place.key, label: place.label, body: place.body, source: row }));
  });
}

/** A place's world, as the rows' query reads it. */
function placeWorld(body: Record<string, unknown>): string {
  return typeof body.worldKey === "string" ? body.worldKey : typeof body.world === "string" ? body.world : "world";
}

function worldPlacements(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  kind: string,
  worldKey: string,
): Promise<Placement[]> {
  return manager
    .getRepository(Placement)
    .createQueryBuilder("placement")
    .where("placement.tenantId = :tenantId", { tenantId })
    .andWhere("placement.compositionId = :compositionId", { compositionId })
    .andWhere("placement.kind = :kind", { kind })
    .andWhere("placement.deletedAt IS NULL")
    .andWhere(
      "COALESCE(placement.body ->> 'worldKey', placement.body ->> 'world', 'world') = :worldKey",
      { worldKey },
    )
    .orderBy("placement.key", "ASC")
    .getMany();
}

function populationModule(
  region: Placement,
  moduleId: string,
  inhabitantIndex: number,
): boolean {
  return (
    Array.isArray(region.body.modules) &&
    region.body.modules.some((value) => {
      if (
        !isRecord(value) ||
        value.type !== "population" ||
        value.id !== moduleId ||
        !isRecord(value.config)
      )
        return false;
      const count = Number(value.config.count);
      return Number.isSafeInteger(count) && inhabitantIndex < count;
    })
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function flowPageId(value: unknown): string | null {
  return isRecord(value) && typeof value.id === "string" && isUuid(value.id)
    ? value.id
    : null;
}
