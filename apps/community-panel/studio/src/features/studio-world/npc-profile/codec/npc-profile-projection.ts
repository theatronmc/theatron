import type {
  NpcPageBody,
  NpcPageComponentDetail,
  NpcProfileAuthoringProjection,
  NpcProfileFocus,
  PlacementDetail,
  PageNodeCommandResult,
} from "@apeyron-engineering/shared-types";
import {
  npcDefinitionNode,
  MODULE_TYPE,
  NPC_PAGE_ENTITY_TYPES,
  canonicalWorldMapLocalId,
  crowdFields,
  normalizeRegionPolicy,
  populationSubject,
  regionRuntimeKey,
  withCrowdInhabitant,
} from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/save-units/contract";
import { DEFAULT_NPC_POINT } from "@/features/authoring-kernel/world-model/domain/marker";
import type { MapMarker, MapZone, WorldMap } from "@/features/authoring-kernel/world-model/domain/model";
import {
  followedNpcPageName,
  npcPageMarker,
  npcPageMarkers,
  npcPointSettings,
  withBookPageLabel,
  withPageCharacter,
} from "@/features/authoring-kernel/world-model/npc-page-character";
import { populationPageLabel, populationPageSaveInput } from "@/features/authoring-kernel/world-model/population-page";

export interface NpcProfileCatalogSnapshot {
  compositionId: string;
  revision: string;
  roster: NpcProfileAuthoringProjection["roster"];
  map: WorldMap;
  focus: NpcProfileAuthoringProjection["focus"];
  worldKey: string;
  saveIdentityAvailable?: boolean;
}

type PageFocus = Extract<NpcProfileFocus, { kind: "page" }>;
type PopulationFocus = Extract<NpcProfileFocus, { kind: "population" }>;

export function npcProfileProjectionToCatalog(
  projection: NpcProfileAuthoringProjection,
  worldKey: string,
): NpcProfileCatalogSnapshot {
  const markers = projection.patrol.points.map(patrolMarker);
  const zones = projection.patrol.regions.map(patrolZone);
  if (projection.focus?.kind === "page") {
    const focus = projection.focus;
    const placements = npcPageMarkers(focus.page).filter(
      (marker) => !focus.subjectNodeId || marker.npcPage?.subjectNodeId === focus.subjectNodeId,
    );
    const marker =
      placements.find(
        (entry) => focus.page.body.nodes.find((node) => node.id === entry.npcPage?.nodeId)?.config.world === worldKey,
      ) ??
      placements[0] ??
      npcPageMarker(focus.page, null, focus.subjectNodeId);
    const subject = npcDefinitionNode(focus.page.body, marker.npcPage?.subjectNodeId);
    replaceByKey(markers, {
      ...marker,
      npc: npcPointSettings(isRecord(subject?.config.definition) ? subject.config.definition : null, null),
    });
  } else if (projection.focus?.kind === "population") replaceByKey(zones, populationZone(projection.focus));
  return {
    compositionId: projection.composition.id,
    revision: projection.revision,
    roster: structuredClone(projection.roster),
    map: { markers, zones },
    focus: structuredClone(projection.focus),
    worldKey,
  };
}

export async function npcProfileSaveInput(
  snapshot: NpcProfileCatalogSnapshot,
  map: WorldMap,
): Promise<CompositionSaveUnitInput | null> {
  if (snapshot.saveIdentityAvailable === false) throw new Error("Reload the NPC profile before saving it again.");
  const focus = snapshot.focus;
  if (!focus) throw new Error("NPC profile not found.");
  if (focus.kind === "population") {
    const zone = map.zones.find((candidate) => candidate.placementId === focus.region.id);
    const module = zone?.modules?.find((candidate) => candidate.id === focus.moduleId);
    const inhabitants = Array.isArray(module?.config.inhabitants) ? module.config.inhabitants : [];
    const found = inhabitants.find((candidate) => isRecord(candidate) && candidate.index === focus.inhabitantIndex);
    const inhabitant = isRecord(found) ? structuredClone(found) : null;
    if (focus.page)
      return crowdSave(focus.page, focus.inhabitantIndex, inhabitant, {
        region: regionRuntimeKey(focus.region),
        module: focus.moduleId,
      });
    if (!inhabitant) return null;
    const newId = () => globalThis.crypto.randomUUID();
    return populationPageSaveInput({
      book: focus.book,
      pageId: newId(),
      label: populationPageLabel(
        { label: focus.region.label, populations: populationCount(focus.region) },
        focus.moduleId,
      ),
      region: regionRuntimeKey(focus.region),
      module: focus.moduleId,
      newId,
      inhabitant: { index: focus.inhabitantIndex, profile: inhabitant },
    });
  }
  const marker = pageMarkerIn(map, focus);
  if (!marker) throw new Error("The deleted NPC requires removing its page from the Book.");
  return characterSave(focus, marker);
}

export function npcProfileCharacterMarker(snapshot: NpcProfileCatalogSnapshot, map: WorldMap): MapMarker | undefined {
  return snapshot.focus?.kind === "page" ? pageMarkerIn(map, snapshot.focus) : undefined;
}

export function npcProfilePageImpact(
  focus: NpcProfileFocus | null,
): { placements: number; dialogues: number; interaction: number } | null {
  if (focus?.kind !== "page") return null;
  const nodes = focus.page.body.nodes;
  const counted = (type: string) => nodes.filter((node) => node.nodeType === type).length;
  return {
    placements: counted("placement"),
    dialogues: counted("dialogue"),
    interaction: nodes.filter(
      (node) => !NPC_PAGE_ENTITY_TYPES.includes(node.nodeType as (typeof NPC_PAGE_ENTITY_TYPES)[number]),
    ).length,
  };
}

export function npcProfileAcceptedWithoutRefresh(
  snapshot: NpcProfileCatalogSnapshot,
  map: WorldMap,
  result?: PageNodeCommandResult,
): NpcProfileCatalogSnapshot {
  const focus = snapshot.focus;
  if (!focus) return { ...snapshot, map, saveIdentityAvailable: false };
  if (focus.kind === "population") {
    return focus.page
      ? { ...snapshot, map, focus: { ...focus, page: { ...focus.page, lockVersion: focus.page.lockVersion + 1 } } }
      : { ...snapshot, map, saveIdentityAvailable: false };
  }
  const marker = pageMarkerIn(map, focus);
  if (!marker) return { ...snapshot, map, saveIdentityAvailable: false };
  const saved = savedCharacter(focus, marker);
  return {
    ...snapshot,
    map,
    focus: {
      ...focus,
      page: {
        ...focus.page,
        body: saved.body,
        label: saved.name ?? focus.page.label,
        lockVersion: result?.pageRevision ?? focus.page.lockVersion + 1,
      },
      book: saved.name
        ? {
            ...focus.book,
            body: withBookPageLabel(focus.book.body, focus.page.body.pageId, saved.name),
            lockVersion: result?.bookRevision ?? focus.book.lockVersion + 1,
          }
        : { ...focus.book, lockVersion: result?.bookRevision ?? focus.book.lockVersion },
    },
  };
}

function pageMarkerIn(map: WorldMap, focus: PageFocus): MapMarker | undefined {
  return map.markers.find(
    (candidate) =>
      candidate.npcPage?.componentId === focus.page.id &&
      (!focus.subjectNodeId || candidate.npcPage.subjectNodeId === focus.subjectNodeId),
  );
}

function savedCharacter(focus: PageFocus, marker: MapMarker): { body: NpcPageBody; name: string | null } {
  const body = withPageCharacter(focus.page.body, marker);
  return { body, name: followedNpcPageName(focus.page, body) };
}

function characterSave(focus: PageFocus, marker: MapMarker): CompositionSaveUnitInput {
  const result = emptySave({ type: "flow-page", resourceKey: focus.page.key });
  const { body, name } = savedCharacter(focus, marker);
  const { page, book } = focus;
  result.updateComponents.push({
    id: page.id,
    input: {
      body,
      ...(name ? { label: name } : {}),
      expectedLockVersion: page.lockVersion,
      schemaVersion: page.schemaVersion,
    },
  });
  if (name)
    result.updateComponents.push({
      id: book.id,
      input: {
        body: withBookPageLabel(book.body, page.body.pageId, name),
        expectedLockVersion: book.lockVersion,
        schemaVersion: book.schemaVersion,
      },
    });
  return result;
}

function crowdSave(
  page: NpcPageComponentDetail,
  index: number,
  profile: Record<string, unknown> | null,
  binding: { region: string; module: string },
): CompositionSaveUnitInput {
  const subject = populationSubject(page.body, binding);
  if (!subject) throw new Error("The population page doesn't have its population: reload the profile.");
  const result = emptySave({ type: "flow-page", resourceKey: page.key });
  result.updateComponents.push({
    id: page.id,
    input: {
      body: withCrowdInhabitant(page.body, index, profile, subject.id),
      expectedLockVersion: page.lockVersion,
      schemaVersion: page.schemaVersion,
    },
  });
  return result;
}

function populationZone(focus: PopulationFocus): MapZone {
  const zone = regionZone(focus.region);
  const character = focus.page
    ? populationSubject(focus.page.body, { region: regionRuntimeKey(focus.region), module: focus.moduleId })
    : undefined;
  if (character?.nodeType !== "crowd") return zone;
  const crowd = crowdFields(character.config);
  return {
    ...zone,
    modules: zone.modules?.map((module) =>
      module.id === focus.moduleId ? { ...module, config: { ...module.config, ...crowd } } : module,
    ),
  };
}

function emptySave(unit: CompositionSaveUnitInput["unit"]): CompositionSaveUnitInput {
  return {
    unit,
    createComponents: [],
    updateComponents: [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}

function populationCount(row: PlacementDetail): number {
  return (Array.isArray(row.body.modules) ? row.body.modules : []).filter(
    (module) => isRecord(module) && module.type === MODULE_TYPE.POPULATION,
  ).length;
}

function regionZone(row: PlacementDetail): MapZone {
  const body = row.body;
  const shape = recordValue(body.shape) ?? {};
  const vertices = Array.isArray(shape.vertices)
    ? shape.vertices.flatMap((value) => {
        const point = recordValue(value);
        const x = numberValue(point?.x);
        const z = numberValue(point?.z);
        return x === null || z === null ? [] : [{ x, z }];
      })
    : [];
  return zoneFrom(row.key, row.label, vertices, {
    id: stringValue(row.authoringMetadata.zoneId) ?? canonicalWorldMapLocalId(row.key),
    placementId: row.id,
    modules: Array.isArray(body.modules) ? (structuredClone(body.modules) as MapZone["modules"]) : [],
    flags: normalizeRegionPolicy(recordValue(body.flags) ?? {}),
    priority: numberValue(body.priority) ?? 0,
  });
}

function patrolZone(row: NpcProfileAuthoringProjection["patrol"]["regions"][number]): MapZone {
  return zoneFrom(row.key, row.label, row.vertices, { id: `catalog:${row.key}`, modules: [] });
}
function zoneFrom(
  key: string,
  label: string,
  vertices: Array<{ x: number; z: number }>,
  extra: Partial<MapZone>,
): MapZone {
  const xs = vertices.map((point) => point.x);
  const zs = vertices.map((point) => point.z);
  return {
    id: extra.id ?? `catalog:${key}`,
    key,
    kind: "region",
    label,
    vertices,
    x1: xs.length ? Math.min(...xs) : 0,
    z1: zs.length ? Math.min(...zs) : 0,
    x2: xs.length ? Math.max(...xs) : 0,
    z2: zs.length ? Math.max(...zs) : 0,
    ...extra,
  };
}
function patrolMarker(row: NpcProfileAuthoringProjection["patrol"]["points"][number]): MapMarker {
  return {
    id: `catalog:${row.key}`,
    key: row.key,
    kind: row.kind === "world-point" ? "poi" : row.kind,
    label: row.label,
    x: row.x,
    z: row.z,
    ...(row.kind === "npc" ? { npc: DEFAULT_NPC_POINT } : {}),
  };
}
function replaceByKey<T extends { key: string }>(values: T[], next: T): void {
  const index = values.findIndex((value) => value.key === next.key);
  if (index < 0) values.push(next);
  else values[index] = next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function recordValue(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}
function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
