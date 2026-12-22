import { isDeepStrictEqual } from "node:util";
import { regionRuntimeKey, type PopulationRegionMove } from "@apeyron-engineering/shared-types";
import { populationCrowdSchema } from "engine/modules/authoring/modules/kinds/population.module.ts";

/**
 * What the population rules read of a Region: a stored row, or a Region page's Region — its key and
 * its Behaviours (Sprint 155c).
 */
export interface RegionRow {
  key: string;
  body: Record<string, unknown>;
}

/** A Region one write touched, as it stood before the write and after it (`null` when gone). */
export interface RegionWrite {
  before: RegionRow;
  after: RegionRow | null;
}

/** What a population module holds of its crowd when nobody authored one. */
const UNAUTHORED_CROWD = populationCrowdSchema.parse({});

/** The ids of a Region's population modules. */
export function populationModuleIds(region: RegionRow): Set<string> {
  return new Set(populationModules(region).map((module) => module.id as string));
}

/**
 * How one write moved its Regions, for the population pages bound to them (Sprint 154e-3b): each
 * Region whose runtime key changed, that lost a population module or that is gone, keyed by the key
 * it held before — with its key and modules after, or `null` when gone. A Region that kept its key
 * and every population module did not move.
 */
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

/**
 * A population inhabitant's name: its profile's — the one whose `index` is its own — trimmed, else its
 * Region's label and its number. Capture names the inhabitant's programs with it (Sprint 154e-3c),
 * the NPC sheet its roster.
 */
export function populationInhabitantLabel(regionLabel: string, profiles: unknown, index: number): string {
  const name = (Array.isArray(profiles) ? profiles : []).map(recordOf).find((profile) => profile.index === index)?.name;
  return typeof name === "string" && name.trim() ? name.trim() : `${regionLabel} · NPC ${index + 1}`;
}

/** Why a population page may not bind a module; capture and the save units report the same codes. */
export interface PopulationBindingIssue {
  code: "npc-page.population-region-missing" | "npc-page.population-module-missing" | "npc-page.population-coexists";
  message: string;
}

/**
 * Whether a population page may bind a Region's module (Sprint 154e-3), among the live Regions: a
 * Region holds the key, and every Region holding it has the population module, holding no crowd of
 * its own — two authorities for one crowd, which capture never chooses between. (Region keys are not
 * unique yet; capture writes a page onto each Region holding its key.)
 */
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

/** Why a Region write may not stand: a population's crowd lives on its page. */
export interface RegionCrowdIssue {
  code: "population.crowd-on-region";
  message: string;
}

/**
 * Whether a Region write gives a population module a crowd that it did not hold before (Sprint
 * 154e-3b; `before` is `null` for a new Region). Leaving an older one as stored, or emptying it, stands.
 */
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

/**
 * A module config that names its crowd itself, read as the module's schema reads it: a goal stored
 * before a field of it existed is still the unauthored one.
 */
function holdsCrowd(config: Record<string, unknown>): boolean {
  return !isDeepStrictEqual(crowdReading(config), UNAUTHORED_CROWD);
}

/**
 * A module config's crowd as its schema reads it — so a save filling the schema's defaults leaves an
 * older crowd as it was — or as stored, when the schema refuses it.
 */
function crowdReading(config: Record<string, unknown>): unknown {
  const stored = Object.fromEntries(Object.entries(config).filter(([field]) => field in UNAUTHORED_CROWD));
  const crowd = populationCrowdSchema.safeParse(stored);
  return crowd.success ? crowd.data : stored;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
