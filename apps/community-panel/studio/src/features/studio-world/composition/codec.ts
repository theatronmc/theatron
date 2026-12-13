import {
  CONTENT_KIND,
  canonicalJson,
  canonicalWorldMapLocalId,
  isNpcPage,
  newNpcPage,
  normalizeNpcOrientation,
  normalizeRegionPolicy,
  bookWithChapterPage,
  nextNpcPageLabel,
  NPC_CHAPTER,
  npcKeyCandidate,
  REGION_SCHEMA_VERSION,
  type CompositionAuthoringSnapshot,
  type CompositionComponentDetail,
  type CreateCompositionComponentInput,
  type CreatePlacementInput,
  type FlowBookBody,
  type FlowPageNode,
  type NpcPageBody,
  type PlacementDetail,
  type UpdateCompositionComponentInput,
  type UpdatePlacementInput,
} from "@apeyron-engineering/shared-types";
import {
  pointPayload,
  readPoi,
  readSpawn,
} from "@/features/authoring-kernel/world-model/domain/marker";
import {
  npcPageMarker,
  followedNpcPageName,
  withBookPageLabel,
  withPageCharacter,
  type NpcPageRow,
} from "@/features/authoring-kernel/world-model/npc-page-character";
import {
  canonicalPolygon,
  polygonBounds,
} from "@/features/authoring-kernel/world-model/domain/geometry";
import { minecraftColorValue } from "@/lib/minecraft-colors";
import { resolvePlacementWorldKey } from "@/features/authoring-kernel/world-model/world-placement";
import {
  DEFAULT_FLAGS,
  normalizeWorldMap,
  regionPresetKind,
  type MapMarker,
  type MapZone,
  type RegionBehaviorLayout,
  type RegionFlags,
  type WorldMap,
} from "@/features/authoring-kernel/world-model/domain/model";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";

const AUTHORING_WORLD_POINT_KIND = "world-point";

export type CompositionRows = Pick<
  CompositionAuthoringSnapshot,
  "components" | "placements"
>;

export interface WorldMapCompositionResourceAvailability {
  worldKey: string;
  markerIds: string[];
  regionIds: string[];
}

export type AuthoringSaveUnit =
  | { type: "map" }
  | { type: "conversation"; id: string }
  | { type: "npc-page"; componentId: string }
  | { type: "new-npc"; pageId: string; position: { x: number; z: number } }
  | { type: "scoped-flow"; handle: string };

type ComponentUpdateInput = UpdateCompositionComponentInput & {
  authoringMetadata?: Record<string, unknown>;
};

type PlacementUpdateInput = UpdatePlacementInput & {
  authoringMetadata?: Record<string, unknown>;
  bodyPatch?: Record<string, unknown>;
  removeBodyKeys?: string[];
  regionBehaviorsPatch?: unknown[];
};

export type CompositionSavePlan = CompositionSaveUnitInput;

export interface SaveWriterInput {
  compositionId: string;
  worldKey: string;
  discoveredWorldCount: number;
  map: WorldMap;
  rows: CompositionRows;
  createComponent: (operation: {
    compositionId: string;
    input: CreateCompositionComponentInput;
  }) => Promise<void>;
  updateComponent: (operation: {
    id: string;
    compositionId: string;
    input: ComponentUpdateInput;
  }) => Promise<void>;
  deleteComponent: (operation: {
    id: string;
    compositionId: string;
  }) => Promise<void>;
  createPlacement: (operation: {
    compositionId: string;
    input: CreatePlacementInput;
  }) => Promise<void>;
  updatePlacement: (operation: {
    id: string;
    compositionId: string;
    input: PlacementUpdateInput;
  }) => Promise<void>;
  deletePlacement: (operation: {
    id: string;
    compositionId: string;
  }) => Promise<void>;
}

function emptySaveOperations(): Omit<CompositionSavePlan, "unit"> {
  return {
    createComponents: [],
    updateComponents: [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}

export async function planAuthoringSaveUnit(
  input: Pick<
    SaveWriterInput,
    "compositionId" | "worldKey" | "discoveredWorldCount" | "map" | "rows"
  >,
  unit: AuthoringSaveUnit,
  contextComponents: CreateCompositionComponentInput[] = [],
): Promise<CompositionSavePlan> {
  const operations = emptySaveOperations();
  const writer: SaveWriterInput = {
    ...input,
    map: normalizeWorldMap(input.map),
    createComponent: async ({ input: operation }) => {
      operations.createComponents.push(operation);
    },
    updateComponent: async ({ id, input: operation }) => {
      operations.updateComponents.push({ id, input: operation });
    },
    deleteComponent: async ({ id }) => {
      const row = input.rows.components.find(
        (candidate) => candidate.id === id,
      );
      if (!row) throw new Error("Component to delete not found.");
      operations.deleteComponents.push({
        id,
        expectedLockVersion: row.lockVersion,
      });
    },
    createPlacement: async ({ input: operation }) => {
      operations.createPlacements.push(operation);
    },
    updatePlacement: async ({ id, input: operation }) => {
      operations.updatePlacements.push({ id, input: operation });
    },
    deletePlacement: async ({ id }) => {
      const row = input.rows.placements.find(
        (candidate) => candidate.id === id,
      );
      if (!row) throw new Error("Placement to delete not found.");
      operations.deletePlacements.push({
        id,
        expectedLockVersion: row.lockVersion,
      });
    },
  };
  await writeAuthoringSaveUnit(writer, unit);
  operations.createComponents.push(...contextComponents);
  const plan = { unit: describeSaveUnit(unit, operations, input.rows), ...operations };
  if (unit.type !== "map" && changedRowCount(plan) === 0) {
    throw new Error(
      "This change no longer has a resource to save. Reload the page.",
    );
  }
  return plan;
}

export function changedRowCount(plan: Omit<CompositionSavePlan, "unit">): number {
  return (
    plan.createComponents.length +
    plan.updateComponents.length +
    plan.deleteComponents.length +
    plan.createPlacements.length +
    plan.updatePlacements.length +
    plan.deletePlacements.length
  );
}

function describeSaveUnit(
  unit: AuthoringSaveUnit,
  operations: Pick<CompositionSavePlan, "updatePlacements">,
  rows: CompositionRows,
): CompositionSavePlan["unit"] {
  if (unit.type === "map") return { type: "map" };
  if (unit.type === "conversation")
    return { type: "conversation", resourceKey: `conversation:${unit.id}` };
  if (unit.type === "npc-page") {
    const row = rows.components.find((candidate) => candidate.id === unit.componentId);
    if (!row) throw new Error("NPC page to save not found.");
    return { type: "flow-page", resourceKey: row.key };
  }
  if (unit.type === "new-npc") return { type: "flow-book", resourceKey: "server:flow-book" };
  const operation = operations.updatePlacements[0];
  const row = operation
    ? rows.placements.find((candidate) => candidate.id === operation.id)
    : null;
  if (!row) throw new Error("Region resource to save not found.");
  return { type: "scoped-flow", resourceKey: row.key };
}

async function writeAuthoringSaveUnit(
  input: SaveWriterInput,
  unit: AuthoringSaveUnit,
): Promise<void> {
  if (unit.type === "map") return writeMapToComposition(input);
  const componentsByKey = new Map(
    input.rows.components.map((row) => [row.key, row]),
  );
  const placementsByKey = new Map(
    input.rows.placements.map((row) => [row.key, row]),
  );
  if (unit.type === "conversation") {
    const conversation = input.map.conversations?.find(
      (item) => item.id === unit.id,
    );
    const key = `conversation:${unit.id}`;
    const existing = componentsByKey.get(key);
    if (!conversation) {
      if (existing)
        await input.deleteComponent({
          id: existing.id,
          compositionId: input.compositionId,
        });
      return;
    }
    await upsertComponent(input, existing, {
      kind: CONTENT_KIND.GLOBAL_FLOW,
      key,
      label: conversation.title,
      body: { conversation },
      authoringMetadata: existing?.authoringMetadata ?? {
        worldMap: true,
        saveUnit: "conversation",
      },
      schemaVersion: 1,
    });
    return;
  }
  if (unit.type === "new-npc") {
    const newId = () => globalThis.crypto.randomUUID();
    const book = input.rows.components.find((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
    const label = nextNpcPageLabel(book?.body as FlowBookBody | undefined);
    const key = npcKeyCandidate(`${label} ${unit.pageId.slice(0, 8)}`);
    const page: NpcPageBody = {
      schemaVersion: 1,
      pageId: unit.pageId,
      ...newNpcPage({ label, key, newId, placement: { world: input.worldKey, position: { ...unit.position, y: null } } }),
    };
    const body = bookWithChapterPage(book?.body as FlowBookBody | undefined, NPC_CHAPTER, { id: unit.pageId, label }, newId);
    if (book) {
      await input.updateComponent({
        id: book.id,
        compositionId: input.compositionId,
        input: { body, expectedLockVersion: book.lockVersion, schemaVersion: book.schemaVersion },
      });
    } else {
      await input.createComponent({
        compositionId: input.compositionId,
        input: { kind: CONTENT_KIND.FLOW_BOOK, key: "server:flow-book", label: "Flow Book", body, schemaVersion: 1 },
      });
    }
    await input.createComponent({
      compositionId: input.compositionId,
      input: { kind: CONTENT_KIND.FLOW_PAGE, key: `flow-page:${unit.pageId}`, label, body: page, schemaVersion: 1, authoringMetadata: { generatedName: true } },
    });
    return;
  }
  if (unit.type === "npc-page") {
    const row = input.rows.components.find((candidate) => candidate.id === unit.componentId);
    const npcMarker = input.map.markers.find((item) => item.npcPage?.componentId === unit.componentId);
    if (!row || !npcMarker) return;
    const current = row.body as unknown as NpcPageBody;
    const body = withPageCharacter(current, npcMarker);
    const name = followedNpcPageName({ authoringMetadata: row.authoringMetadata, body: current }, body);
    const book = input.rows.components.find((candidate) => candidate.kind === CONTENT_KIND.FLOW_BOOK);
    if (name && !book) throw new Error("Flow Book not found: reload the map.");
    await input.updateComponent({
      id: row.id,
      compositionId: input.compositionId,
      input: { body, ...(name ? { label: name } : {}), expectedLockVersion: row.lockVersion, schemaVersion: row.schemaVersion },
    });
    if (name && book) await input.updateComponent({
      id: book.id,
      compositionId: input.compositionId,
      input: { body: withBookPageLabel(book.body as unknown as FlowBookBody, current.pageId, name), expectedLockVersion: book.lockVersion, schemaVersion: book.schemaVersion },
    });
    return;
  }
  const marker = input.map.markers.find((item) =>
    ownerMatches(item, unit.handle),
  );
  const zone = input.map.zones.find((item) => ownerMatches(item, unit.handle));
  const owner = marker ?? zone;
  if (!owner) return;
  const key = worldMapResourceKey(owner);
  const existing = placementsByKey.get(key);
  if (!existing)
    throw new Error("Save the position on the map first, then this unit.");
  await input.updatePlacement({
    id: existing.id,
    compositionId: input.compositionId,
    input: {
      ...(owner.flow
        ? { bodyPatch: { flow: owner.flow } }
        : { removeBodyKeys: ["flow"] }),
      expectedLockVersion: existing.lockVersion,
      schemaVersion: existing.schemaVersion,
    },
  });
}

export async function writeMapToComposition(input: SaveWriterInput) {
  const selectedPlacements = input.rows.placements.filter(
    (row) =>
      resolvePlacementWorldKey(
        row,
        input.discoveredWorldCount,
        input.worldKey,
      ) === input.worldKey,
  );
  const placementsByKey = new Map(
    selectedPlacements.map((row) => [row.key, row]),
  );
  const wantedPlacementKeys = new Set<string>();

  await writeNpcPages(input);
  for (const [index, marker] of input.map.markers.entries()) {
    if (marker.kind === "npc") continue;
    const key = worldMapResourceKey(marker);
    wantedPlacementKeys.add(key);
    const existingPlacement = placementsByKey.get(key);
    await upsertPlacement(input, existingPlacement, {
      kind: AUTHORING_WORLD_POINT_KIND,
      key,
      label: marker.label,
      body: preserveScopedFlow(
        pointPayload(
          { ...marker, key } as MapMarker & {
            kind: "spawn" | "poi";
          },
          input.worldKey,
        ) as unknown as Record<string, unknown>,
        existingPlacement?.body,
      ),
      authoringMetadata: ownedWorldMapMetadata(existingPlacement, {
        worldMap: true,
        markerId: marker.id,
        worldCollection: "markers",
        worldOrder: index,
      }),
      schemaVersion: 1,
    });
  }

  for (const [index, zone] of input.map.zones.entries()) {
    const key = worldMapResourceKey(zone);
    wantedPlacementKeys.add(key);
    const existingPlacement = placementsByKey.get(key);
    await upsertPlacement(input, placementsByKey.get(key), {
      kind: CONTENT_KIND.REGION,
      key,
      label: zone.label,
      body: preserveRegionBehavior(
        regionBody(zone, key, input.worldKey),
        existingPlacement?.body,
      ),
      authoringMetadata: regionAuthoringMetadata(
        zone,
        ownedWorldMapMetadata(existingPlacement, {
          worldMap: true,
          zoneId: zone.id,
          worldCollection: "zones",
          worldOrder: input.map.markers.length + index,
          ...(zone.color ? { regionColor: zone.color } : {}),
        }),
      ),
      schemaVersion: REGION_SCHEMA_VERSION,
    });
  }

  await Promise.all(
    selectedPlacements
      .filter(
        (row) =>
          row.authoringMetadata.worldMap === true &&
          !wantedPlacementKeys.has(row.key),
      )
      .map((row) =>
        input.deletePlacement({
          id: row.id,
          compositionId: input.compositionId,
        }),
      ),
  );
}

/** Emit placement changes scoped to this world while preserving the other page nodes and edges. */
async function writeNpcPages(input: SaveWriterInput): Promise<void> {
  const standing = new Map<string, MapMarker>();
  for (const marker of input.map.markers) {
    if (marker.kind !== "npc") continue;
    if (!marker.npcPage?.nodeId) throw new Error("This NPC doesn't have a page. Reload the map.");
    standing.set(`${marker.npcPage.componentId}/${marker.npcPage.nodeId}`, marker);
  }
  for (const row of npcPageRows(input.rows)) {
    const page = row.body;
    const here = (node: FlowPageNode) => placedIn(node, input.worldKey);
    const markerOf = (node: FlowPageNode) => (here(node) ? standing.get(`${row.id}/${node.id}`) : undefined);
    const removed = new Set(page.nodes.filter((node) => here(node) && !markerOf(node)).map((node) => node.id));
    const next: NpcPageBody = {
      ...page,
      nodes: page.nodes.flatMap((node) => {
        if (removed.has(node.id)) return [];
        const marker = markerOf(node);
        return [marker ? standingAt(node, marker) : node];
      }),
      edges: page.edges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target)),
    };
    if (canonicalJson(next) === canonicalJson(page)) continue;
    await input.updateComponent({
      id: row.id,
      compositionId: input.compositionId,
      input: { body: next, expectedLockVersion: row.lockVersion, schemaVersion: row.schemaVersion },
    });
  }
}

function standingAt(node: FlowPageNode, marker: MapMarker): FlowPageNode {
  const position = recordField(node.config, "position");
  const facing = recordField(node.config, "orientation");
  const moved =
    numberField(position, "x") !== marker.x ||
    numberField(position, "z") !== marker.z ||
    nullableNumberField(position, "y") !== (marker.y ?? null);
  const turned =
    marker.orientation !== undefined &&
    ((numberField(facing, "yaw") ?? 0) !== marker.orientation.yaw ||
      (numberField(facing, "pitch") ?? 0) !== marker.orientation.pitch);
  if (!moved && !turned) return node;
  return {
    ...node,
    config: {
      ...node.config,
      ...(moved ? { position: { ...position, x: marker.x, y: marker.y ?? null, z: marker.z } } : {}),
      ...(turned && marker.orientation ? { orientation: normalizeNpcOrientation(marker.orientation) } : {}),
    },
  };
}

function placedIn(node: FlowPageNode, worldKey: string): boolean {
  return node.nodeType === "placement" && node.config.world === worldKey;
}

function npcPageRows(rows: CompositionRows): Array<NpcPageRow & { lockVersion: number; schemaVersion: number }> {
  return rows.components.flatMap((row) => {
    if (row.kind !== CONTENT_KIND.FLOW_PAGE) return [];
    const body = row.body as unknown as NpcPageBody;
    return Array.isArray(body.nodes) && isNpcPage(body) ? [{ ...row, body }] : [];
  });
}

export function mapFromComposition(
  rows: CompositionRows,
  worldKey: string,
  discoveredWorldCount: number,
): WorldMap {
  const markers: MapMarker[] = [];
  const zones: MapZone[] = [];
  for (const placement of sortWorldRows(rows.placements)) {
    if (
      resolvePlacementWorldKey(placement, discoveredWorldCount, worldKey) !==
      worldKey
    )
      continue;
    const collection = placement.authoringMetadata.worldCollection;
    if (collection === "zones" || placement.kind === CONTENT_KIND.REGION) {
      zones.push(zoneFromPlacement(placement));
    } else if (placement.kind === AUTHORING_WORLD_POINT_KIND) {
      markers.push(pointMarkerFromPlacement(placement));
    }
  }
  for (const row of npcPageRows(rows)) {
    for (const node of row.body.nodes) {
      if (placedIn(node, worldKey)) markers.push(npcPageMarker(row, node));
    }
  }
  const conversations = rows.components.find(
    (row) => row.key === "server:conversations",
  );
  const normalizedConversations = rows.components
    .filter((row) => row.key.startsWith("conversation:"))
    .map((row) => row.body.conversation)
    .filter((value): value is NonNullable<WorldMap["conversations"]>[number] =>
      Boolean(value && typeof value === "object"),
    );
  return normalizeWorldMap({
    markers,
    zones,
    ...(normalizedConversations.length > 0
      ? { conversations: normalizedConversations }
      : Array.isArray(conversations?.body.conversations)
        ? {
            conversations: conversations.body
              .conversations as WorldMap["conversations"],
          }
        : {}),
  });
}

export function worldMapResourceAvailabilityFromComposition(
  rows: CompositionRows,
  worldKeys: readonly string[],
): WorldMapCompositionResourceAvailability[] {
  return worldKeys.map((worldKey) => {
    const map = mapFromComposition(rows, worldKey, worldKeys.length);
    return {
      worldKey,
      markerIds: map.markers.map(({ id }) => id),
      regionIds: map.zones.map(({ id }) => id),
    };
  });
}

async function upsertComponent(
  input: SaveWriterInput,
  existing: CompositionComponentDetail | undefined,
  next: {
    kind: string;
    key: string;
    label: string;
    body: Record<string, unknown>;
    authoringMetadata: Record<string, unknown>;
    schemaVersion: number;
  },
) {
  if (existing) {
    await input.updateComponent({
      id: existing.id,
      compositionId: input.compositionId,
      input: {
        label: next.label,
        body: next.body,
        authoringMetadata: next.authoringMetadata,
        expectedLockVersion: existing.lockVersion,
        schemaVersion: next.schemaVersion,
      },
    });
    return;
  }
  await input.createComponent({
    compositionId: input.compositionId,
    input: next,
  });
}

async function upsertPlacement(
  input: SaveWriterInput,
  existing: PlacementDetail | undefined,
  next: {
    kind: string;
    key: string;
    label: string;
    body: Record<string, unknown>;
    authoringMetadata: Record<string, unknown>;
    schemaVersion: number;
  },
) {
  if (existing) {
    await input.updatePlacement({
      id: existing.id,
      compositionId: input.compositionId,
      input: {
        label: next.label,
        body: next.body,
        authoringMetadata: next.authoringMetadata,
        expectedLockVersion: existing.lockVersion,
        schemaVersion: next.schemaVersion,
      },
    });
    return;
  }
  await input.createPlacement({
    compositionId: input.compositionId,
    input: next,
  });
}

function pointMarkerFromPlacement(placement: PlacementDetail): MapMarker {
  const body = placement.body;
  const kind = body.kind === "spawn" || body.kind === "poi" ? body.kind : "poi";
  return {
    id: stringMeta(placement, "markerId") ?? canonicalWorldMapLocalId(placement.key),
    placementId: placement.id,
    key: stringField(body, "key") ?? placement.key,
    kind,
    label: stringField(body, "label") ?? placement.label,
    x: numberField(body, "x") ?? 0,
    z: numberField(body, "z") ?? 0,
    y: nullableNumberField(body, "y"),
    ...(kind === "poi" ? { poi: readPoi(recordField(body, "config")) } : {}),
    ...(kind === "spawn"
      ? { spawn: readSpawn(recordField(body, "config")) }
      : {}),
    ...(scopedFlowField(body) ? { flow: scopedFlowField(body) } : {}),
  };
}

function zoneFromPlacement(placement: PlacementDetail): MapZone {
  const body = placement.body;
  const shape = recordField(body, "shape");
  const storedFlags = recordField(body, "flags");
  const flags = normalizeRegionPolicy({
    ...DEFAULT_FLAGS,
    ...storedFlags,
  }) as RegionFlags;
  const storedVertices = Array.isArray(shape.vertices)
    ? shape.vertices.flatMap((candidate) => {
        if (
          !candidate ||
          typeof candidate !== "object" ||
          Array.isArray(candidate)
        )
          return [];
        const vertex = candidate as Record<string, unknown>;
        const x = numberField(vertex, "x");
        const z = numberField(vertex, "z");
        return x === undefined || z === undefined ? [] : [{ x, z }];
      })
    : [];
  const vertices = canonicalPolygon(
    storedVertices.length >= 3
      ? storedVertices
      : [
          { x: 0, z: 0 },
          { x: 16, z: 0 },
          { x: 16, z: 16 },
          { x: 0, z: 16 },
        ],
  );
  const bounds = polygonBounds(vertices);
  const modules = Array.isArray(body.modules)
    ? (body.modules as NonNullable<MapZone["modules"]>)
    : [];
  const behaviorLayout = regionBehaviorLayoutField(placement.authoringMetadata) ?? {};
  return {
    id: stringMeta(placement, "zoneId") ?? canonicalWorldMapLocalId(placement.key),
    placementId: placement.id,
    key: stringField(body, "key") ?? placement.key,
    kind: regionPresetKind(flags),
    label: stringField(body, "label") ?? placement.label,
    color: minecraftColorValue(stringMeta(placement, "regionColor")),
    vertices,
    ...bounds,
    priority: numberField(body, "priority") ?? 0,
    parentKey: stringField(body, "parentKey") ?? null,
    flags,
    modules,
    ...(Object.keys(behaviorLayout).length > 0 ? { behaviorLayout } : {}),
    ...(scopedFlowField(body) ? { flow: scopedFlowField(body) } : {}),
  };
}

function regionAuthoringMetadata(
  zone: MapZone,
  current: Record<string, unknown>,
): Record<string, unknown> {
  const behaviorLayout = zone.behaviorLayout ?? {};
  return {
    ...current,
    ...(Object.keys(behaviorLayout).length > 0 ||
    zone.behaviorLayout !== undefined
      ? { regionBehaviorLayout: behaviorLayout }
      : {}),
  };
}

function ownedWorldMapMetadata(
  current: PlacementDetail | undefined,
  owned: Record<string, unknown>,
): Record<string, unknown> {
  const additive = { ...(current?.authoringMetadata ?? {}) };
  delete additive.worldMap;
  delete additive.markerId;
  delete additive.zoneId;
  delete additive.worldCollection;
  delete additive.worldOrder;
  delete additive.regionColor;
  delete additive.regionBehaviorLayout;
  return { ...additive, ...owned };
}

function regionBehaviorLayoutField(
  metadata: Record<string, unknown>,
): RegionBehaviorLayout | undefined {
  const value = metadata.regionBehaviorLayout;
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const positions = Object.entries(value).flatMap(([id, candidate]) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      return [];
    const position = candidate as Record<string, unknown>;
    const x = numberField(position, "x");
    const y = numberField(position, "y");
    return x === undefined || y === undefined ? [] : [[id, { x, y }] as const];
  });
  return positions.length > 0 ? Object.fromEntries(positions) : undefined;
}

function regionBody(
  zone: MapZone,
  key: string,
  worldKey: string,
): Record<string, unknown> {
  return withScopedFlow(
    {
      key,
      label: zone.label,
      world: worldKey,
      shape: {
        vertices: canonicalPolygon(zone.vertices),
        yMin: null,
        yMax: null,
      },
      priority: Math.round(zone.priority ?? 0),
      parentKey: zone.parentKey ?? null,
      flags: zone.flags,
      modules: zone.modules ?? [],
    },
    zone.flow,
  );
}

function withScopedFlow<T extends Record<string, unknown>>(
  body: T,
  flow: MapMarker["flow"] | MapZone["flow"],
): T {
  return flow ? { ...body, flow } : body;
}

function preserveScopedFlow(
  next: Record<string, unknown>,
  current?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...withoutFlow(next),
    ...(current?.flow ? { flow: current.flow } : {}),
  };
}

/** Serialize map-owned Region fields and preserve the stored event flow. */
function preserveRegionBehavior(
  next: Record<string, unknown>,
  current?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...preserveScopedFlow(next, current),
    modules: Array.isArray(next.modules) ? next.modules : [],
  };
}

function withoutFlow(body: Record<string, unknown>): Record<string, unknown> {
  const next = { ...body };
  delete next.flow;
  return next;
}

function ownerMatches(
  owner: { id: string; key: string; placementId?: string },
  handle: string,
): boolean {
  return (
    owner.id === handle || owner.key === handle || owner.placementId === handle
  );
}

export function worldMapResourceKey(row: {
  key: string;
  id: string;
  kind?: string;
}): string {
  if (/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(row.key))
    return row.key;
  const namespace =
    row.kind === "spawn" ? "spawn" : row.kind === "poi" ? "poi" : "region";
  return `${namespace}:${canonicalWorldMapLocalId(`${row.key || namespace}-${row.id}`)}`;
}

function sortWorldRows<
  T extends { authoringMetadata: Record<string, unknown>; updatedAt: string },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const orderA = numberField(a.authoringMetadata, "worldOrder");
    const orderB = numberField(b.authoringMetadata, "worldOrder");
    if (orderA !== undefined || orderB !== undefined)
      return (
        (orderA ?? Number.MAX_SAFE_INTEGER) -
        (orderB ?? Number.MAX_SAFE_INTEGER)
      );
    return a.updatedAt.localeCompare(b.updatedAt);
  });
}

function stringMeta(
  row: { authoringMetadata: Record<string, unknown> },
  key: string,
): string | undefined {
  return stringField(row.authoringMetadata, key);
}

function recordField(
  source: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> {
  const value = source?.[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function scopedFlowField(
  source: Record<string, unknown>,
): MapMarker["flow"] | undefined {
  const flow = recordField(source, "flow");
  if (
    flow.schemaVersion !== 1 ||
    !Array.isArray(flow.nodes) ||
    !Array.isArray(flow.edges)
  )
    return undefined;
  return flow as unknown as MapMarker["flow"];
}

function stringField(
  source: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value ? value : undefined;
}

function numberField(
  source: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  const value = source?.[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function nullableNumberField(
  source: Record<string, unknown> | undefined,
  key: string,
): number | null {
  const value = source?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
