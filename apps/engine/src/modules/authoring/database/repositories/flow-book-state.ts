import { BadRequestException, ConflictException, UnprocessableEntityException } from "@nestjs/common";
import { Brackets, In, IsNull, type EntityManager } from "typeorm";
import {
  CONTENT_KIND,
  RESERVED_CHAPTERS,
  inspectFlowBookGraph,
  partitionBookPages,
  type BookPageBody,
  type BookPageView,
  type CharacterPageEdge,
  type NpcCaptureRows,
  type NpcPageBody,
  type FlowBookBody,
  type FlowBookGraphInspection,
  type FlowPageNode,
  type PlacePageBody,
} from "@apeyron-engineering/shared-types";
import {
  nodePlaceReferences,
  placeReferenceIndex,
  hasPlaceReference,
} from "engine/modules/authoring/domain/node-place-references.ts";
import { CompositionComponent } from "engine/modules/authoring/database/entities/composition-component.entity.ts";
import { Placement } from "engine/modules/authoring/database/entities/placement.entity.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import {
  NO_STORED_NPC_KEYS,
  admitNpcPages,
  npcPageConversationIssues,
  npcPageRowIssues,
  storedNpcKeys,
  type StoredNpcKeys,
} from "engine/modules/authoring/domain/npc-page-rows.ts";
import {
  publishedPlacePages,
  storedPlaceKeys,
  type PublishedPlacePages,
} from "engine/modules/authoring/domain/place-page-rows.ts";

/** The key of a composition's one Flow Book component. */
export const FLOW_BOOK_KEY = "server:flow-book";

export interface FlowBookState {
  pages: CompositionComponent[];
  graph: FlowBookGraphInspection;
}

/**
 * The Flow Book's integrity, checked inside a write's transaction after its mutations and before
 * it commits, so a failed write rolls back whole: the book names exactly its live pages, every
 * stored body is well formed, and the graph raises no diagnostic — reference diagnostics only when
 * the caller validates references. `null` while the composition has no Flow Book. Shared by the
 * save unit and chapter install.
 */
export async function assertFlowBookIntegrity(
  manager: EntityManager,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
  tenantId: string,
  compositionId: string,
  validateFlowReferences: boolean,
): Promise<FlowBookState | null> {
  const books = await manager.find(CompositionComponent, {
    where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_BOOK, deletedAt: IsNull() },
  });
  const pages = await manager.find(CompositionComponent, {
    where: { tenantId, compositionId, kind: CONTENT_KIND.FLOW_PAGE, deletedAt: IsNull() },
  });
  const storyResources = validateFlowReferences
    ? await manager.find(CompositionComponent, {
        where: {
          tenantId,
          compositionId,
          kind: In([CONTENT_KIND.VARIABLE, CONTENT_KIND.EXTERNAL_VALUE]),
          deletedAt: IsNull(),
        },
      })
    : [];
  if (books.length === 0 && pages.length === 0) return null;
  const [book] = books;
  const referencedPageIds = books.length === 1 && book ? flowBookPageIds(book.body) : null;
  const storedPageIds = pages.map(flowPageRowId);
  const consistent =
    referencedPageIds !== null &&
    storedPageIds.every((pageId): pageId is string => pageId !== null) &&
    referencedPageIds.length === storedPageIds.length &&
    referencedPageIds.every((pageId) => storedPageIds.includes(pageId));
  if (!consistent || !book)
    throw new BadRequestException("The Flow Book must reference exactly its own active Flow Pages.");
  const bodies = pages.map((page) =>
    requireBookPageBody(kinds.projectStored(page.kind, page.schemaVersion, page.body).body),
  );
  const graph = inspectFlowBookGraph(
    requireFlowBookBody(book.body),
    bodies,
    validateFlowReferences ? storyResources : undefined,
  );
  const { npcPages, placePages } = partitionBookPages(bodies);
  const npc = admitNpcPages(npcPages, NO_STORED_NPC_KEYS);
  const places = publishedPlacePages(
    placePages,
    storedPlaceKeys(npc.rows.placements.map((row) => ({ kind: CONTENT_KIND.NPC, ...row }))),
    kinds,
    modules,
  );
  const references = bodies.flatMap((page) =>
    page.nodes.flatMap((node) => nodePlaceReferences(node).map((reference) => ({ page, node, reference }))),
  );
  const storedPoints =
    references.length && validateFlowReferences
      ? await manager.find(Placement, {
          select: { kind: true, key: true, body: true },
          where: { tenantId, compositionId, kind: CONTENT_KIND.WORLD_POINT, deletedAt: IsNull() },
        })
      : [];
  const pointIndex = placeReferenceIndex([...storedPoints, ...places.rows]);
  const invalid = [
    ...graph.diagnostics.filter((issue) => validateFlowReferences || !issue.code.startsWith("flow-book.reference-")),
    // An NPC page's rows meet the rules today's rows are saved by (Sprint 154b), and the dialogues it
    // opens exist (Sprint 154c).
    ...npcPages.flatMap((page) => npcPageRowIssues(page, kinds)),
    // Two NPC pages never share a key: capture would leave both out.
    ...npc.diagnostics,
    ...(npcPages.length
      ? npcPageConversationIssues(npcPages, await readStoredConversationIds(manager, tenantId, compositionId))
      : []),
    // A place page's rows meet the rules today's rows are written by, and no other page — a place
    // page, or an NPC page's placement — holds its keys (Sprint 155b). A stored row holding one
    // leaves it out at capture, so the rows it stands for may stay until they are gone.
    ...places.diagnostics,
    ...(validateFlowReferences
      ? references
          .filter(({ reference }) => !hasPlaceReference(pointIndex, reference))
          .map(({ page, node, reference }) => ({
            code: "flow-book.reference-missing",
            path: `pages.${page.pageId}.nodes.${node.id}.config.${reference.path}`,
            message: "The node's destination does not exist or is not the required type.",
            details: {
              sourcePageId: page.pageId,
              sourceNodeId: node.id,
              key: reference.key,
              destinationKind: reference.destinationKind,
            },
          }))
      : []),
  ];
  if (invalid.length) throw new UnprocessableEntityException({ message: invalid[0]?.message, diagnostics: invalid });
  return { pages, graph };
}

/**
 * A composition's NPC pages as capture publishes them (Sprint 154b), for the readers that resolve NPCs
 * and dialogues by key outside a capture — the extension resource providers — admitted against the
 * stored rows by the rule capture applies (`admitNpcPages`). Read in the caller's transaction,
 * share-locked when `lock` (a publication's freeze).
 */
export async function projectedNpcPages(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  lock: boolean,
): Promise<NpcCaptureRows> {
  const pages = (await readNpcPages(manager, tenantId, compositionId, lock)).map(({ page }) => page);
  if (!pages.length)
    return { definitions: [], placements: [], programs: [], owners: [], dialogues: [], populations: [] };
  return admitNpcPages(pages, await readStoredNpcKeys(manager, tenantId, compositionId)).rows;
}

/**
 * A composition's place pages as capture publishes them (Sprint 155b) — their rows, and the Regions
 * admitted "Senza area" (155c) — for what resolves Regions and points by key outside a capture: the
 * extension readers, and the population bindings a save checks. By capture's own path
 * (`publishedPlacePages`): written as capture writes them, and admitted against the stored placements
 * and the NPC pages' admitted ones. Read in the caller's transaction, share-locked when `lock`.
 */
export async function projectedPlacePages(
  manager: EntityManager,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
  tenantId: string,
  compositionId: string,
  lock: boolean,
): Promise<PublishedPlacePages> {
  const pages = (await readPlacePages(manager, tenantId, compositionId, lock)).map(({ page }) => page);
  if (!pages.length) return { rows: [], unplacedRegions: [] };
  const stored = await manager.find(Placement, {
    select: { kind: true, key: true, body: true },
    where: { tenantId, compositionId, deletedAt: IsNull() },
  });
  const npcPlacements = (await projectedNpcPages(manager, tenantId, compositionId, lock)).placements.map((row) => ({
    kind: CONTENT_KIND.NPC,
    ...row,
  }));
  const { rows, unplacedRegions } = publishedPlacePages(
    pages,
    storedPlaceKeys([...stored, ...npcPlacements]),
    kinds,
    modules,
  );
  return { rows, unplacedRegions };
}

/** A composition's NPC pages with their rows, read in the caller's transaction — share-locked when `lock`. */
export function readNpcPages(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  lock: boolean,
): Promise<Array<{ row: CompositionComponent; page: NpcPageBody }>> {
  return readCharacterPages(manager, tenantId, compositionId, lock, "npc");
}

/** A composition's place pages with their rows (Sprint 155b), read likewise. */
export function readPlacePages(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  lock: boolean,
): Promise<Array<{ row: CompositionComponent; page: PlacePageBody }>> {
  return readCharacterPages(manager, tenantId, compositionId, lock, "place");
}

type BookPageOf<K extends BookPageView["kind"]> = Extract<BookPageView, { kind: K }>["page"];

/**
 * A composition's character pages of one stem, `npc` or `place`. `characterPageKindOf` in SQL: the page
 * holds a character of one of the stem's kinds (a JSONB containment per character node type); then
 * `bookPage` tells each page's kind, a page holding an NPC being an NPC page.
 */
async function readCharacterPages<K extends "npc" | "place">(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  lock: boolean,
  stem: K,
): Promise<Array<{ row: CompositionComponent; page: BookPageOf<K> }>> {
  const characters = stem === "npc" ? ["npc", "crowd", "dialogue"] : ["region", "point", "spawn"];
  const query = manager
    .getRepository(CompositionComponent)
    .createQueryBuilder("component")
    .where(
      "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind = :kind AND component.deletedAt IS NULL",
      { tenantId, compositionId, kind: CONTENT_KIND.FLOW_PAGE },
    )
    .andWhere(
      new Brackets((holds) =>
        characters.forEach((nodeType, index) =>
          holds.orWhere(`component.body -> 'nodes' @> CAST(:character${index} AS jsonb)`, {
            [`character${index}`]: JSON.stringify([{ nodeType }]),
          }),
        ),
      ),
    )
    .orderBy("component.id", "ASC");
  const rows = await (lock ? query.setLock("pessimistic_read") : query).getMany();
  return rows.flatMap((row) => {
    return isBookPageBody(row.body) ? [{ row, page: row.body as BookPageOf<K> }] : [];
  });
}

/** The stored dialogues' ids: each `conversation:<id>` component's, and the retired aggregate's. */
export async function readStoredConversationIds(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
): Promise<ReadonlySet<string>> {
  const rows = await manager
    .getRepository(CompositionComponent)
    .createQueryBuilder("component")
    .where(
      "component.tenantId = :tenantId AND component.compositionId = :compositionId AND component.kind = :kind AND component.deletedAt IS NULL",
      { tenantId, compositionId, kind: CONTENT_KIND.GLOBAL_FLOW },
    )
    .andWhere("(component.key = :aggregate OR component.key LIKE :prefix)", {
      aggregate: "server:conversations",
      prefix: "conversation:%",
    })
    .getMany();
  return storedNpcKeys({
    componentKeys: rows.map((row) => row.key),
    conversationAggregate: rows.find((row) => row.key === "server:conversations")?.body,
    placementKeys: [],
  }).conversations;
}

/**
 * A stored dialogue an NPC page opens cannot be deleted while no NPC page holds one by its id —
 * the refusal the dialogue check would otherwise raise on the next save (Sprint 154c).
 */
export async function assertConversationUnopened(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
  row: CompositionComponent,
): Promise<void> {
  if (row.kind !== CONTENT_KIND.GLOBAL_FLOW || !row.key.startsWith("conversation:")) return;
  const conversationId = row.key.slice("conversation:".length);
  const pages = (await readNpcPages(manager, tenantId, compositionId, false)).map(({ page }) => page);
  if (!pages.length) return;
  const remaining = new Set(
    [...(await readStoredConversationIds(manager, tenantId, compositionId))].filter((id) => id !== conversationId),
  );
  const usages = npcPageConversationIssues(pages, remaining).filter(
    (issue) => issue.details?.conversationId === conversationId,
  );
  if (usages.length)
    throw new ConflictException({
      code: "npc-page.conversation-referenced",
      message: "The dialogue is opened by NPC pages. Remove the listed nodes first.",
      conversationId,
      usages,
    });
}

/** What the composition's stored rows hold that an NPC page may collide with. */
export async function readStoredNpcKeys(
  manager: EntityManager,
  tenantId: string,
  compositionId: string,
): Promise<StoredNpcKeys> {
  const components = await manager.find(CompositionComponent, {
    select: { key: true },
    where: { tenantId, compositionId, deletedAt: IsNull() },
  });
  const aggregate = await manager.findOne(CompositionComponent, {
    where: { tenantId, compositionId, key: "server:conversations", deletedAt: IsNull() },
  });
  const placements = await manager.find(Placement, {
    select: { key: true },
    where: { tenantId, compositionId, deletedAt: IsNull() },
  });
  return storedNpcKeys({
    componentKeys: components.map((row) => row.key),
    conversationAggregate: aggregate?.body,
    placementKeys: placements.map((row) => row.key),
  });
}

/** The Quest keys latched in the advanced editor (ADR-0094), from the book's metadata. */
export function advancedKeys(book: CompositionComponent | null): string[] {
  const keys = book?.authoringMetadata.advancedQuestKeys;
  return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
}

export function requireFlowBookBody(body: Record<string, unknown>): FlowBookBody {
  if (!isFlowBookBody(body)) throw new BadRequestException("The saved Flow Book body is not valid.");
  return body;
}

export function flowBookPageIds(body: Record<string, unknown>): string[] | null {
  if (!Array.isArray(body.pages)) return null;
  const ids = body.pages.map((entry) =>
    entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string"
      ? (entry as { id: string }).id
      : null,
  );
  return ids.every((id): id is string => id !== null) ? ids : null;
}

export function flowPageRowId(row: CompositionComponent): string | null {
  const pageId = typeof row.body.pageId === "string" ? row.body.pageId : null;
  return pageId !== null && row.key === `flow-page:${pageId}` ? pageId : null;
}

/** A stored page body of any kind — which one is `bookPage`'s to tell. */
export function requireBookPageBody(body: Record<string, unknown>): BookPageBody {
  if (!isBookPageBody(body)) throw new BadRequestException("The saved Flow Page body is not valid.");
  return body;
}

function isFlowBookBody(body: Record<string, unknown>): body is FlowBookBody {
  return (
    body.schemaVersion === 1 &&
    Array.isArray(body.chapters) &&
    body.chapters.every(isFlowBookChapter) &&
    Array.isArray(body.pages) &&
    body.pages.every(isFlowBookPageEntry)
  );
}

function isFlowBookChapter(value: unknown): value is FlowBookBody["chapters"][number] {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    (value.reserved === undefined || (RESERVED_CHAPTERS as readonly unknown[]).includes(value.reserved))
  );
}

function isFlowBookPageEntry(value: unknown): value is FlowBookBody["pages"][number] {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    (value.chapterId === null || typeof value.chapterId === "string")
  );
}

function isBookPageBody(body: Record<string, unknown>): body is BookPageBody {
  return (
    body.schemaVersion === 1 &&
    typeof body.pageId === "string" &&
    Array.isArray(body.nodes) &&
    body.nodes.every(isFlowPageNode) &&
    Array.isArray(body.edges) &&
    body.edges.every(isBookPageEdge) &&
    isFlowPageViewport(body.viewport)
  );
}

function isFlowPageNode(value: unknown): value is FlowPageNode {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.nodeType !== "string" ||
    !isRecord(value.config) ||
    !finiteNumber(value.x) ||
    !finiteNumber(value.y)
  )
    return false;
  const metadata = value.authoringMetadata;
  return (
    metadata === undefined ||
    (isRecord(metadata) &&
      isRecord(metadata.expandedObjective) &&
      typeof metadata.expandedObjective.questNodeId === "string" &&
      typeof metadata.expandedObjective.objectiveNodeId === "string")
  );
}

/** A gameplay edge names both ports; only a character page's may imply them or wait (the kind holds each page to its own). */
function isBookPageEdge(value: unknown): value is CharacterPageEdge {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.source === "string" &&
    (value.sourcePort === undefined || typeof value.sourcePort === "string") &&
    typeof value.target === "string" &&
    (value.targetPort === undefined || typeof value.targetPort === "string") &&
    (value.waitSeconds === undefined || finiteNumber(value.waitSeconds))
  );
}

function isFlowPageViewport(value: unknown): value is BookPageBody["viewport"] {
  return isRecord(value) && finiteNumber(value.x) && finiteNumber(value.y) && finiteNumber(value.zoom);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
