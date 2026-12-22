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

export interface MapMarker {
  id: string;
  placementId?: string;
  npcPage?: { componentId: string; pageId: string; nodeId: string | null; subjectNodeId?: string };
  key: string;
  kind: MarkerKind;
  label: string;
  x: number;
  z: number;
  y?: number | null;
  role?: string;
  orientation?: NpcOrientation;
  spawn?: SpawnSettings | null;
  poi?: PoiSettings | null;
  npc?: NpcPointSettings | null;
  flow?: ScopedFlow;
}

export interface ZoneModule {
  id: string;
  type: string;
  config: Record<string, unknown>;
}

export type RegionBehaviorLayout = Record<string, { x: number; y: number }>;

export type RegionFlags = RegionPolicy;

export const DEFAULT_FLAGS: RegionFlags = DEFAULT_REGION_POLICY;

export function regionPresetFlags(kind: ZoneKind, current: RegionFlags = DEFAULT_FLAGS): RegionFlags {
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

export function regionPresetSelection(flags: RegionFlags): "standard" | "pvp" | "safe" | "protected" | "custom" {
  const policy = normalizeRegionPolicy(flags);
  const pvp = regionPermissionState(policy.pvp);
  const build = regionPermissionState(policy.build);
  const entry = regionPermissionState(policy.entry);
  if (regionPolicyHasAdditionalOverrides(policy)) return "custom";
  if (pvp === "allow" && build === "inherit" && entry === "inherit") return "pvp";
  if (pvp === "deny" && build === "inherit" && entry === "inherit") return "safe";
  if (pvp === "inherit" && build === "deny" && entry === "inherit") return "protected";
  if (pvp === "inherit" && build === "inherit" && entry === "inherit") return "standard";
  return "custom";
}

export interface MapZone {
  id: string;
  placementId?: string;
  key: string;
  kind: ZoneKind;
  label: string;
  color?: MinecraftColor;
  vertices: PolygonVertex[];
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  priority?: number;
  parentKey?: string | null;
  flags?: RegionFlags;
  modules?: ZoneModule[];
  behaviorLayout?: RegionBehaviorLayout;
  flow?: ScopedFlow;
}

export interface WorldMap {
  markers: MapMarker[];
  zones: MapZone[];
  conversations?: ConversationDefinition[];
}

export const EMPTY_MAP: WorldMap = { markers: [], zones: [] };

export function mapYawToSvgRotation(yaw: number): number {
  return normalizeNpcYaw(yaw);
}

export function normalizeWorldMap(map: Partial<WorldMap> | null | undefined): WorldMap {
  return {
    markers: map?.markers ?? [],
    zones: map?.zones ?? [],
    conversations: map?.conversations ?? [],
  };
}

export type Tool = "select" | "npc" | "poi" | "spawn" | "pvp" | "safe" | "region";

export interface ToolSpec {
  tool: Tool;
  isZone: boolean;
}
