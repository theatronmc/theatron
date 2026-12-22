import { MODULE_TYPE } from "@apeyron-engineering/shared-types";
import {
  type MapMarker,
  type WorldMap,
  DEFAULT_NPC_POINT,
  NPC_MOVEMENTS,
  readNpcPoint,
  type NpcPointSettings,
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  clampCount,
  crowdDefaults,
  isCustomised,
  readOverrides,
  type CrowdDefaults,
  type Override,
  type OverridePatch,
  worldMapHref,
} from "@/features/authoring-kernel/public";
import { canonicalOperationalWorldPath } from "@/lib/studio-route-contract";

export interface Crowd {
  zoneId: string;
  zoneKey: string;
  zoneLabel: string;
  moduleId: string;
  config: Record<string, unknown>;
  count: number;
  defaults: CrowdDefaults;
  patrolAnchor: { x: number; z: number; label: string };
  patrolPolygon: Array<{ x: number; z: number }>;
}

export function npcRosterEmptyStateMapHref(serverId: string, worldKey: string): string {
  return `${canonicalOperationalWorldPath(serverId)}?world=${encodeURIComponent(worldKey)}`;
}

export function readCrowds(map: WorldMap): Crowd[] {
  const crowds: Crowd[] = [];
  for (const zone of map.zones) {
    for (const mod of zone.modules ?? []) {
      if (mod.type !== MODULE_TYPE.POPULATION) continue;
      crowds.push({
        zoneId: zone.id,
        zoneKey: zone.key,
        zoneLabel: zone.label,
        moduleId: mod.id,
        config: mod.config,
        count: clampCount(mod.config.count),
        defaults: crowdDefaults(mod.config),
        patrolAnchor: {
          x: zone.vertices.reduce((sum, point) => sum + point.x, 0) / zone.vertices.length,
          z: zone.vertices.reduce((sum, point) => sum + point.z, 0) / zone.vertices.length,
          label: zone.label,
        },
        patrolPolygon: zone.vertices,
      });
    }
  }
  return crowds;
}

export function keyOf(moduleId: string, index: number): string {
  return `${moduleId}#${index}`;
}

export function pageKeyOf(marker: MapMarker): string | null {
  return marker.npcPage
    ? marker.npcPage.subjectNodeId
      ? `node:${marker.npcPage.subjectNodeId}`
      : `page:${marker.npcPage.pageId}`
    : null;
}

export function regionPanelHref(serverId: string, worldKey: string, zoneId: string): string {
  return worldMapHref(canonicalOperationalWorldPath(serverId), {
    world: worldKey,
    selection: { type: "region", id: zoneId },
    panel: "inspector",
    camera: null,
  });
}

export function readPoints(map: WorldMap): MapMarker[] {
  return (map.markers ?? []).filter((m) => m.kind === "npc");
}

export function pointAsOverride(settings: NpcPointSettings): Override {
  return {
    index: 0,
    name: settings.name,
    skin: settings.skin,
    skinSource: settings.skinSource,
    character: null,
    movement: settings.movement,
    roamRadius: settings.roamRadius,
    speed: settings.speed,
    pauseSeconds: settings.pauseSeconds,
    equipment: settings.equipment,
    goal: settings.goal,
    inventory: settings.inventory,
    lookClose: settings.lookClose,
    pose: settings.pose,
    nameplate: settings.nameplate,
    patrol: settings.patrol,
    properties: settings.properties,
  };
}

function applyPointPatch(settings: NpcPointSettings, patch: OverridePatch): NpcPointSettings {
  return {
    ...settings,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.skin !== undefined ? { skin: patch.skin } : {}),
    ...(patch.skinSource !== undefined ? { skinSource: patch.skinSource } : {}),
    ...(patch.movement !== undefined
      ? {
          movement: NPC_MOVEMENTS.includes(patch.movement as NpcPointSettings["movement"])
            ? (patch.movement as NpcPointSettings["movement"])
            : "idle",
        }
      : {}),
    ...(patch.roamRadius !== undefined
      ? {
          roamRadius:
            patch.roamRadius === null ? DEFAULT_NPC_POINT.roamRadius : Math.max(1, Math.min(128, patch.roamRadius)),
        }
      : {}),
    ...(patch.speed !== undefined
      ? {
          speed: patch.speed === "slow" || patch.speed === "fast" ? patch.speed : "normal",
        }
      : {}),
    ...(patch.pauseSeconds !== undefined ? { pauseSeconds: patch.pauseSeconds ?? DEFAULT_NPC_POINT.pauseSeconds } : {}),
    ...(patch.equipment !== undefined ? { equipment: patch.equipment ?? DEFAULT_NPC_POINT.equipment } : {}),
    ...(patch.goal !== undefined ? { goal: patch.goal ?? DEFAULT_GOAL } : {}),
    ...(patch.inventory !== undefined ? { inventory: patch.inventory ?? [] } : {}),
    ...(patch.lookClose !== undefined ? { lookClose: patch.lookClose ?? null } : {}),
    ...(patch.pose !== undefined ? { pose: patch.pose ?? "stand" } : {}),
    ...(patch.nameplate !== undefined ? { nameplate: patch.nameplate ?? DEFAULT_NAMEPLATE } : {}),
    ...(patch.patrol !== undefined ? { patrol: patch.patrol ?? null } : {}),
    ...(patch.properties !== undefined ? { properties: patch.properties ?? {} } : {}),
  };
}

export function withInhabitantPatch(prev: WorldMap, moduleId: string, index: number, fields: OverridePatch): WorldMap {
  return {
    ...prev,
    zones: prev.zones.map((zone) => ({
      ...zone,
      modules: (zone.modules ?? []).map((mod) => {
        if (mod.id !== moduleId) return mod;
        const overrides = readOverrides(mod.config.inhabitants);
        const current = overrides.find((override) => override.index === index) ?? { index };
        const updated: Override = { ...current, ...fields };
        const rest = overrides.filter((override) => override.index !== index);
        const inhabitants = (isCustomised(updated) ? [...rest, updated] : rest).sort((a, b) => a.index - b.index);
        return { ...mod, config: { ...mod.config, inhabitants } };
      }),
    })),
  };
}

export function withPointPatch(prev: WorldMap, markerId: string, fields: OverridePatch): WorldMap {
  return {
    ...prev,
    markers: prev.markers.map((marker) => {
      if (marker.id !== markerId) return marker;
      const npc = applyPointPatch(readNpcPoint(marker.npc), fields);
      const label = fields.name !== undefined ? (fields.name ?? marker.label) : marker.label;
      return { ...marker, label, npc: { ...npc, name: null } };
    }),
  };
}

export function withInhabitantReset(prev: WorldMap, moduleId: string, index: number): WorldMap {
  return {
    ...prev,
    zones: prev.zones.map((zone) => ({
      ...zone,
      modules: (zone.modules ?? []).map((mod) => {
        if (mod.id !== moduleId) return mod;
        const merged = readOverrides(mod.config.inhabitants).filter((o) => o.index !== index);
        return { ...mod, config: { ...mod.config, inhabitants: merged } };
      }),
    })),
  };
}

export function withoutMarker(prev: WorldMap, markerId: string): WorldMap {
  return {
    ...prev,
    markers: prev.markers.filter((candidate) => candidate.id !== markerId),
  };
}

export function findPointForSelection(points: MapMarker[], selection: string | null): MapMarker | null {
  if (!selection?.startsWith("page:") && !selection?.startsWith("node:")) return null;
  return points.find((p) => pageKeyOf(p) === selection || `page:${p.npcPage?.pageId}` === selection) ?? null;
}
