import {
  DEFAULT_REGION_POLICY,
  normalizeRegionPolicy,
  normalizeNpcYaw,
  regionPermissionState,
  regionPolicyHasAdditionalOverrides,
  type ConversationDefinition,
  type NpcOrientation,
  type RegionPolicy,
  type ScopedFlow,
} from "@apeyron-engineering/shared-types";
import type { NpcPointSettings, PoiSettings, SpawnSettings } from "./marker";
import type { PolygonVertex } from "./geometry";
import type { MinecraftColor } from "@/lib/minecraft-colors";

export type MarkerKind = "npc" | "poi" | "spawn";
export type ZoneKind = "pvp" | "safe" | "protected" | "region";

/** Marker settings are optional so readers can default missing fields in stored maps. */
export interface MapMarker {
  id: string;
  /** Stable route handle for a persisted placement. */
  placementId?: string;
  /** A null node ID identifies an NPC that has not been placed on the map. */
  npcPage?: { componentId: string; pageId: string; nodeId: string | null; subjectNodeId?: string };
  /** Authored key used by rules and other definitions. */
  key: string;
  kind: MarkerKind;
  label: string;
  x: number;
  z: number;
  /** A null or absent height lets the runtime resolve the ground. */
  y?: number | null;
  role?: string;
  /** NPC-only authored Base Orientation. Absent means Minecraft's zero-angle default. */
  orientation?: NpcOrientation;
  spawn?: SpawnSettings | null;
  poi?: PoiSettings | null;
  npc?: NpcPointSettings | null;
  /** Owner-scoped behavior graph for NPC, POI or spawn markers. */
  flow?: ScopedFlow;
}

/** Region behavior with config validated against the registered module schema. */
export interface ZoneModule {
  id: string;
  type: string;
  config: Record<string, unknown>;
}

export type RegionBehaviorLayout = Record<string, { x: number; y: number }>;

/** Built-in region flags. `inherit` defers to the parent region or world. */
export type RegionFlags = RegionPolicy;

export const DEFAULT_FLAGS: RegionFlags = DEFAULT_REGION_POLICY;

export function regionPresetFlags(
  kind: ZoneKind,
  current: RegionFlags = DEFAULT_FLAGS,
): RegionFlags {
  const flags = normalizeRegionPolicy(current);
  if (kind === "pvp") return { ...flags, pvp: { mode: "everyone" } };
  if (kind === "safe") return { ...flags, pvp: { mode: "nobody" } };
  if (kind === "protected") return { ...flags, build: { mode: "nobody" } };
  return {
    ...flags,
    pvp: { mode: "inherit" },
    build: { mode: "inherit" },
    entry: { mode: "inherit" },
  };
}

export function regionPresetKind(flags: RegionFlags): ZoneKind {
  const preset = regionPresetSelection(flags);
  return preset === "standard" || preset === "custom" ? "region" : preset;
}

export function regionPresetSelection(
  flags: RegionFlags,
): "standard" | "pvp" | "safe" | "protected" | "custom" {
  const policy = normalizeRegionPolicy(flags);
  const pvp = regionPermissionState(policy.pvp);
  const build = regionPermissionState(policy.build);
  const entry = regionPermissionState(policy.entry);
  if (regionPolicyHasAdditionalOverrides(policy)) return "custom";
  if (pvp === "allow" && build === "inherit" && entry === "inherit")
    return "pvp";
  if (pvp === "deny" && build === "inherit" && entry === "inherit")
    return "safe";
  if (pvp === "inherit" && build === "deny" && entry === "inherit")
    return "protected";
  if (pvp === "inherit" && build === "inherit" && entry === "inherit")
    return "standard";
  return "custom";
}

/** A polygonal area on the map: presets only seed policy; geometry is always a polygon. */
export interface MapZone {
  id: string;
  /** Stable route handle for a persisted placement. */
  placementId?: string;
  key: string;
  kind: ZoneKind;
  label: string;
  /** Optional editor-only polygon colour. Absent means follow the selected preset. */
  color?: MinecraftColor;
  /** Canonical polygon ring. Bounds below are derived camera/index values, never writable geometry. */
  vertices: PolygonVertex[];
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** Higher wins where nested regions disagree on a flag. Optional; defaults to 0. */
  priority?: number;
  /** Stable authored key of the optional WorldGuard parent Region. */
  parentKey?: string | null;
  flags?: RegionFlags;
  modules?: ZoneModule[];
  /** Editor-only layout for persistent behaviors, stored in Placement authoring metadata. */
  behaviorLayout?: RegionBehaviorLayout;
  flow?: ScopedFlow;
}

export interface WorldMap {
  markers: MapMarker[];
  zones: MapZone[];
  conversations?: ConversationDefinition[];
}

export const EMPTY_MAP: WorldMap = { markers: [], zones: [] };

/** SVG uses the same x/east, y/south basis as Minecraft x/z, so yaw signs stay aligned. */
export function mapYawToSvgRotation(yaw: number): number {
  return normalizeNpcYaw(yaw);
}

export function normalizeWorldMap(
  map: Partial<WorldMap> | null | undefined,
): WorldMap {
  return {
    markers: map?.markers ?? [],
    zones: map?.zones ?? [],
    conversations: map?.conversations ?? [],
  };
}

export type Tool =
  "select" | "npc" | "poi" | "spawn" | "pvp" | "safe" | "region";

export interface ToolSpec {
  tool: Tool;
  /** True for polygon-area tools, false for click-to-place point tools. */
  isZone: boolean;
}
