import {
  CONTENT_KIND,
  populationInhabitantRuntimeKey,
  type AuthoringResourceDiagnostic,
  type CapturedNpcProgramOwner,
  type PopulationCaptureRow,
} from "@apeyron-engineering/shared-types";
import type { CapturePlacement } from "engine/modules/authoring/database/repositories/publish-capture.repository.ts";
import { regionRuntimeKey } from "@apeyron-engineering/shared-types";
import {
  populationBindingIssue,
  populationInhabitantLabel,
  type RegionRow,
} from "engine/modules/authoring/domain/region-population.ts";

/**
 * Population pages written onto the Regions they bind (Sprint 154e-3), in the shape capture reads a
 * Region today: the crowd's fields over its module's config, as authored — a Region keeps its module
 * configs as written, and the page's crowd passed the module's schema at save. Each inhabitant below
 * the module's `count` is an owner of its page's programs (Sprint 154e-3c).
 * A page whose binding breaks `populationBindingIssue` — against every Region holding its key, placed
 * or "Senza area", as the save units check it — is left out and reported, its Region left as stored.
 * The save units refuse such a binding when they write it; this is the backstop for older data. A
 * sound page bound to a Region "Senza area" (`unplacedRegions`) is inert, as an NPC off the map: no
 * crowd, no inhabitant, no report, until its area is drawn (Sprint 155c).
 */
export function withPopulationPages(
  placements: readonly CapturePlacement[],
  populations: readonly PopulationCaptureRow[],
  unplacedRegions: readonly RegionRow[],
): { placements: CapturePlacement[]; owners: CapturedNpcProgramOwner[]; diagnostics: AuthoringResourceDiagnostic[] } {
  const regions = placements.filter((placement) => placement.kind === CONTENT_KIND.REGION);
  const holders: RegionRow[] = [...regions, ...unplacedRegions];
  const waiting = new Set(unplacedRegions.map(regionRuntimeKey));
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const admitted = populations.filter((row) => {
    const issue = populationBindingIssue(row, holders);
    if (issue)
      diagnostics.push({
        ...issue,
        path: `pages.${row.pageId}`,
        details: { pageId: row.pageId, region: row.region, module: row.module },
      });
    return !issue && !waiting.has(row.region);
  });
  const populatedRegions = placements.map((placement) => {
    if (placement.kind !== CONTENT_KIND.REGION) return { placement, owners: [] };
    const region = regionRuntimeKey(placement);
    const bound = admitted.filter((row) => row.region === region);
    return bound.length ? populated(placement, region, bound) : { placement, owners: [] };
  });
  return {
    placements: populatedRegions.map(({ placement }) => placement),
    owners: populatedRegions.flatMap(({ owners }) => owners),
    diagnostics,
  };
}

/** A Region with its bound pages' crowds, and its inhabitants below each module's `count`. */
function populated(
  placement: CapturePlacement,
  region: string,
  bound: readonly PopulationCaptureRow[],
): { placement: CapturePlacement; owners: CapturedNpcProgramOwner[] } {
  const modules = Array.isArray(placement.body.modules) ? (placement.body.modules as unknown[]) : [];
  const owners: CapturedNpcProgramOwner[] = [];
  const nextModules = modules.map((entry) => {
    const module = recordOf(entry);
    const row = module.type === "population" ? bound.find((candidate) => candidate.module === module.id) : undefined;
    if (!row) return entry;
    const config = { ...recordOf(module.config), ...row.crowd };
    const count = Number(config.count ?? 0);
    if (Number.isInteger(count))
      for (let inhabitantIndex = 0; inhabitantIndex < count; inhabitantIndex++)
        owners.push({
          origin: "population-inhabitant",
          ownerKey: populationInhabitantRuntimeKey({
            kind: "population-inhabitant",
            regionKey: region,
            moduleId: row.module,
            inhabitantIndex,
          }),
          label: populationInhabitantLabel(placement.label, config.inhabitants, inhabitantIndex),
          subjectNodeId: row.subjectNodeId,
          pageId: row.pageId,
          sourceKey: placement.key,
        });
    return { ...module, config };
  });
  return { placement: { ...placement, body: { ...placement.body, modules: nextModules } }, owners };
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
