import type { NpcPosition, PlayerPosition } from "@apeyron-engineering/shared-types";
import { MODULE_TYPE } from "@apeyron-engineering/shared-types";
import {
  type MapMarker,
  type WorldMap,
  clampCount,
  readNpcPoint,
  liveNpcHeadSource,
  npcHeadSource,
  type NpcHeadSource,
} from "@/features/authoring-kernel/public";

export type TargetRef =
  | { kind: "player"; key: string }
  | { kind: "liveNpc"; key: string }
  | { kind: "marker"; id: string }
  | { kind: "zone"; id: string };

export interface LegendItem {
  id: string;
  label: string;
  ref: TargetRef;
  population?: number;
  avatar?: { type: "player"; key: string; name: string } | NpcHeadSource;
}

export type LegendCategoryId =
  | "players"
  | "liveNpcs"
  | "spawn"
  | "poi"
  | "regions"
  | "ruleZones";

export interface LegendCategory {
  id: LegendCategoryId;
  items: LegendItem[];
}

export function playerKey(p: PlayerPosition): string {
  return p.uuid ?? p.name;
}

export function liveNpcKey(n: NpcPosition): string {
  return n.key ?? n.name;
}

function zonePopulation(modules: WorldMap["zones"][number]["modules"]): number {
  if (!modules) return 0;
  return modules
    .filter((mod) => mod.type === MODULE_TYPE.POPULATION)
    .reduce((sum, mod) => sum + clampCount((mod.config as { count?: unknown }).count), 0);
}

export function buildCategories(
  map: WorldMap,
  players: PlayerPosition[],
  liveNpcs: NpcPosition[],
  /** Operator mode includes live presence. Authoring mode lists NPC placements. */
  mode: "operator" | "authoring" = "operator",
): LegendCategory[] {
  const authoring = mode === "authoring";
  const playerItems: LegendItem[] = players.map((p) => {
    const key = playerKey(p);
    return {
      id: key,
      label: p.name,
      ref: { kind: "player", key },
      avatar: { type: "player", key, name: p.name },
    };
  });

  const liveNpcItem = (
    n: NpcPosition,
    authored?: ReturnType<typeof readNpcPoint>,
  ): LegendItem => {
    const key = liveNpcKey(n);
    return {
      id: key,
      label: n.name,
      ref: { kind: "liveNpc", key },
      avatar: liveNpcHeadSource(n, authored) ?? undefined,
    };
  };

  const authoredNpcItem = (m: MapMarker): LegendItem => {
    const source = npcHeadSource(readNpcPoint(m.npc));
    return {
      id: m.id,
      label: m.label,
      ref: { kind: "marker", id: m.id } as TargetRef,
      avatar: source ?? undefined,
    };
  };

  const authoredNpcMarkers = map.markers.filter((m) => m.kind === "npc");
  const authoredNpcItems: LegendItem[] = authoredNpcMarkers.map(authoredNpcItem);

  const liveByKey = new Map<string, NpcPosition>();
  for (const n of liveNpcs) if (n.key) liveByKey.set(n.key, n);
  const authoredKeys = new Set(authoredNpcMarkers.map((m) => m.key));
  const operatorNpcItems: LegendItem[] = [
    ...authoredNpcMarkers.map((m) => {
      const live = liveByKey.get(m.key);
      return live ? liveNpcItem(live, readNpcPoint(m.npc)) : authoredNpcItem(m);
    }),
    ...liveNpcs
      .filter((n) => !n.key || !authoredKeys.has(n.key))
      .map((n) => liveNpcItem(n)),
  ];

  const spawnItems: LegendItem[] = map.markers
    .filter((m) => m.kind === "spawn")
    .map((m) => ({ id: m.id, label: m.label, ref: { kind: "marker", id: m.id } }));

  const poiItems: LegendItem[] = map.markers
    .filter((m) => m.kind === "poi")
    .map((m) => ({ id: m.id, label: m.label, ref: { kind: "marker", id: m.id } }));

  const regionItems: LegendItem[] = map.zones
    .filter((z) => z.kind === "region")
    .map((z) => {
      const pop = zonePopulation(z.modules);
      return {
        id: z.id,
        label: z.label,
        ref: { kind: "zone", id: z.id },
        population: pop > 0 ? pop : undefined,
      };
    });

  const ruleZoneItems: LegendItem[] = map.zones
    .filter((z) => z.kind === "pvp" || z.kind === "safe" || z.kind === "protected")
    .map((z) => ({ id: z.id, label: z.label, ref: { kind: "zone", id: z.id } }));

  const liveCategories: LegendCategory[] = authoring
    ? [{ id: "liveNpcs", items: authoredNpcItems }]
    : [
        { id: "players", items: playerItems },
        { id: "liveNpcs", items: operatorNpcItems },
      ];

  return [
    ...liveCategories,
    { id: "spawn", items: spawnItems },
    { id: "poi", items: poiItems },
    { id: "regions", items: regionItems },
    { id: "ruleZones", items: ruleZoneItems },
  ];
}
