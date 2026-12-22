import { isDeepStrictEqual } from "node:util";
import { regionRuntimeKey, type PopulationRegionMove } from "@apeyron-engineering/shared-types";
import { populationCrowdSchema } from "engine/modules/authoring/modules/kinds/population.module.ts";

export interface RegionRow {
  key: string;
  body: Record<string, unknown>;
}

export interface RegionWrite {
  before: RegionRow;
  after: RegionRow | null;
}

const UNAUTHORED_CROWD = populationCrowdSchema.parse({});

export function populationModuleIds(region: RegionRow): Set<string> {
  return new Set(populationModules(region).map((module) => module.id as string));
}

export function populationRegionMoves(writes: readonly RegionWrite[]): Map<string, PopulationRegionMove> {
  const moves = new Map<string, PopulationRegionMove>();
  for (const { before, after } of writes) {
    const move = after ? { region: regionRuntimeKey(after), modules: populationModuleIds(after) } : null;
    const kept =
      move !== null &&
      move.region === regionRuntimeKey(before) &&
      [...populationModuleIds(before)].every((id) => move.modules.has(id));
    if (!kept) moves.set(regionRuntimeKey(before), move);
  }
  return moves;
}

export function populationInhabitantLabel(regionLabel: string, profiles: unknown, index: number): string {
  const name = (Array.isArray(profiles) ? profiles : []).map(recordOf).find((profile) => profile.index === index)?.name;
  return typeof name === "string" && name.trim() ? name.trim() : `${regionLabel} · NPC ${index + 1}`;
}

export interface PopulationBindingIssue {
  code: "npc-page.population-region-missing" | "npc-page.population-module-missing" | "npc-page.population-coexists";
  message: string;
}

export function populationBindingIssue(
  binding: { region: string; module: string },
  regions: readonly RegionRow[],
): PopulationBindingIssue | null {
  const holders = regions.filter((row) => regionRuntimeKey(row) === binding.region);
  if (!holders.length)
    return {
      code: "npc-page.population-region-missing",
      message: `The population's Region ${binding.region} does not exist.`,
    };
  for (const region of holders) {
    const module = populationModules(region).find((entry) => entry.id === binding.module);
    if (!module)
      return {
        code: "npc-page.population-module-missing",
        message: `The Region ${binding.region} does not have the Population module ${binding.module}.`,
      };
    if (holdsCrowd(recordOf(module.config)))
      return {
        code: "npc-page.population-coexists",
        message: `The Population module ${binding.module} of Region ${binding.region} still has its own inhabitants: the page cannot replace them. Empty it, or unlink the page first.`,
      };
  }
  return null;
}

export interface RegionCrowdIssue {
  code: "population.crowd-on-region";
  message: string;
}

export function regionCrowdIssue(before: RegionRow | null, after: RegionRow): RegionCrowdIssue | null {
  const region = regionRuntimeKey(after);
  const previous = new Map(
    (before ? populationModules(before) : []).map((module) => [module.id, crowdReading(recordOf(module.config))]),
  );
  for (const module of populationModules(after)) {
    const config = recordOf(module.config);
    if (holdsCrowd(config) && !isDeepStrictEqual(crowdReading(config), previous.get(module.id)))
      return {
        code: "population.crowd-on-region",
        message: `The Population module ${String(module.id)} of Region ${region} does not hold its own inhabitants: the generic name, objective and profiles live on the population page.`,
      };
  }
  return null;
}

function populationModules(region: RegionRow): Array<Record<string, unknown>> {
  const modules = Array.isArray(region.body.modules) ? region.body.modules : [];
  return modules.map(recordOf).filter((module) => module.type === "population" && typeof module.id === "string");
}

function holdsCrowd(config: Record<string, unknown>): boolean {
  return !isDeepStrictEqual(crowdReading(config), UNAUTHORED_CROWD);
}

function crowdReading(config: Record<string, unknown>): unknown {
  const stored = Object.fromEntries(Object.entries(config).filter(([field]) => field in UNAUTHORED_CROWD));
  const crowd = populationCrowdSchema.safeParse(stored);
  return crowd.success ? crowd.data : stored;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
