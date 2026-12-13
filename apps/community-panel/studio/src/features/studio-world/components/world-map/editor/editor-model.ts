import type { RefObject } from "react";
import type { useTranslations } from "next-intl";
import { Crosshair, Hand, MapPin, Shield, Sparkles, Square, Swords } from "lucide-react";
import { toast } from "sonner";
import { type MapRenderCapability, type MapRenderingPolicy, type MapRenderJobState, type MapTileCoverage, type NpcPosition, type PlayerPosition, normalizeRegionPolicy, regionPolicyValidationIssues } from "@apeyron-engineering/shared-types";
import { useServerWorldCatalog, EMPTY_MAP, type MapMarker, type MapZone, type Tool, type ToolSpec, type WorldMap, DEFAULT_POI, DEFAULT_SPAWN, type WorldMapUrlCamera } from "@/features/authoring-kernel/public";
import { type useAuthoringWorldMap } from "@/features/studio-world/session/use-world-map-authoring";

export const WORLD_MAP_TOOLS: ToolSpec[] = [
  { tool: "select", isZone: false },
  { tool: "npc", isZone: false },
  { tool: "poi", isZone: false },
  { tool: "spawn", isZone: false },
  { tool: "region", isZone: true },
];

type EditorT = ReturnType<typeof useTranslations<"MapEditor">>;

export type ToolId = "select" | "npc" | "poi" | "spawn" | "region";

export const TOOL_ICON: Record<Tool, typeof MapPin> = {
  select: Hand,
  npc: Sparkles,
  poi: MapPin,
  spawn: Crosshair,
  pvp: Swords,
  safe: Shield,
  region: Square,
};

export type RenderControlIntent =
  | "map.render.full.start"
  | "map.render.full.resume"
  | "map.render.cancel";

const RENDER_KEY = {
  "map.render.full.start": "start",
  "map.render.full.resume": "resume",
  "map.render.cancel": "cancel",
} as const;

export function renderActionLabel(
  intent: RenderControlIntent,
  pendingIntent: RenderControlIntent | null,
  t: EditorT,
) {
  const key = RENDER_KEY[intent];
  return pendingIntent === intent
    ? t(`render.${key}.pending`)
    : t(`render.${key}.label`);
}

export function toastRenderResult(
  intent: RenderControlIntent,
  status: "acked" | "rejected" | "failed" | "dispatched",
  t: EditorT,
) {
  const message = t(`render.${RENDER_KEY[intent]}.${status}`);
  if (status === "acked") toast.success(message);
  else if (status === "rejected" || status === "failed") toast.error(message);
  else toast.info(message);
}

export function worldRenderIntent(
  world: {
    tileCoverage: MapTileCoverage;
    renderJob: MapRenderJobState;
    renderCapabilities: MapRenderCapability[];
  },
): RenderControlIntent | null {
  if (
    world.renderJob === "RUNNING" &&
    world.renderCapabilities.includes("WORLD_RENDER_CANCEL")
  ) {
    return "map.render.cancel";
  }
  if (
    world.tileCoverage === "PARTIAL" &&
    world.renderCapabilities.includes("FULL_RENDER_RESUME")
  ) {
    return "map.render.full.resume";
  }
  if (world.renderCapabilities.includes("FULL_RENDER_START")) {
    return "map.render.full.start";
  }
  return null;
}

export function worldStatusSummary(
  world: { tileCoverage: MapTileCoverage; renderJob: MapRenderJobState },
  policy: MapRenderingPolicy | undefined,
  t: EditorT,
) {
  const paused = policy === "PAUSED";
  if (world.renderJob === "RUNNING") {
    return paused ? t("status.runningPaused") : t("status.running");
  }
  if (world.tileCoverage === "PARTIAL") {
    return paused ? t("status.partialPaused") : t("status.partial");
  }
  return paused ? t("status.emptyPaused") : t("status.empty");
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function slugify(label: string, fallback: string): string {
  const s = label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

export function flowRouteHandleForZone(zone: MapZone): string {
  return zone.placementId ?? "";
}

export function flowRouteHandleForMarker(marker: MapMarker): string {
  return marker.placementId ?? "";
}

export function buildMarker(kind: "poi" | "spawn", x: number, z: number, label: string): MapMarker {
  const id = uid();
  const namespace = kind;
  return {
    id,
    key: `${namespace}:${slugify(label, "punto")}-${id}`,
    kind,
    label,
    x: Math.round(x),
    z: Math.round(z),
    y: null,
    ...(kind === "spawn" ? { spawn: { ...DEFAULT_SPAWN } } : {}),
    ...(kind === "poi" ? { poi: { ...DEFAULT_POI } } : {}),
  };
}

export type Selection =
  { type: "marker"; id: string } | { type: "zone"; id: string } | null;

type ScreenPoint = { x: number; y: number };

export function touchMidpoint(
  a: ScreenPoint,
  b: ScreenPoint,
  rect: Pick<DOMRect, "left" | "top">,
): ScreenPoint {
  return {
    x: (a.x + b.x) / 2 - rect.left,
    y: (a.y + b.y) / 2 - rect.top,
  };
}

export function touchDistance(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export const ignoreAction = () => undefined;

export const ignoreMapUpdate = (updater: (map: WorldMap) => WorldMap) => {
  void updater;
};

export const ignoreReassignment = async (
  placementId: string,
  targetWorldKey: string,
) => {
  void placementId;
  void targetWorldKey;
};

export const EMPTY_UNRESOLVED: ReturnType<
  typeof useAuthoringWorldMap
>["unresolvedPlacements"] = [];

export function validAuthoringMap(map: typeof EMPTY_MAP | null): boolean {
  return (
    map?.zones.every(
      (zone) =>
        regionPolicyValidationIssues(normalizeRegionPolicy(zone.flags))
          .length === 0,
    ) ?? true
  );
}

type WorldMapWorkspaceComposition =
  | {
      kind: "operator";
      map: typeof EMPTY_MAP | null;
    }
  | {
      kind: "authoring";
      engine: ReturnType<typeof useAuthoringWorldMap>;
      dirtyNpcProfilesRef: RefObject<Set<string>>;
    };

export type WorldMapWorkspaceProps = {
  serverId: string;
  worldCatalogQuery: ReturnType<typeof useServerWorldCatalog>;
  selectedWorldKey: string | null;
  selectWorld: (worldKey: string) => void;
  selection: Selection;
  inspectorOpen: boolean;
  onSelection: (selection: Selection) => void;
  pendingWorldNavigation: boolean;
  confirmWorldNavigation: () => void;
  cancelWorldNavigation: () => void;
  composition: WorldMapWorkspaceComposition;
  openingCamera?: WorldMapUrlCamera | null;
};

export const EMPTY_LIVE_PLAYERS: PlayerPosition[] = [];

export const EMPTY_LIVE_NPCS: NpcPosition[] = [];

export const EMPTY_LIVE_NPC_KEYS = new Set<string>();

export const EMPTY_SESSION_MARKERS: MapMarker[] = [];

export const EMPTY_SESSION_ZONES: MapZone[] = [];
