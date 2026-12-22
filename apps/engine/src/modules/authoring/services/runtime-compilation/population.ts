import {
  CONTENT_KIND,
  isPointInRegionPolygon,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import { firstDuplicate } from "./resources.ts";

/** A Region's modules have distinct ids: its population inhabitants are keyed by their module's. */
export function validateRegionModuleIds(candidate: PublishCaptureCandidate): void {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const placement of candidate.composition.placements) {
    if (placement.kind !== CONTENT_KIND.REGION) continue;
    const modules = Array.isArray(placement.body.modules) ? placement.body.modules : [];
    const moduleIds = modules.flatMap((module) =>
      module && typeof module === "object" && typeof (module as Record<string, unknown>).id === "string"
        ? [(module as Record<string, unknown>).id as string]
        : [],
    );
    const duplicateModuleId = firstDuplicate(moduleIds);
    if (duplicateModuleId) {
      diagnostics.push({
        code: "compile.region-module-id-duplicate",
        path: `placements.region.${placement.key}.modules`,
        message: `The Region contains two modules with id "${duplicateModuleId}".`,
        details: { regionKey: placement.key, moduleId: duplicateModuleId },
      });
    }
  }
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
}

export function validatePopulationPatrols(candidate: PublishCaptureCandidate): void {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const placement of candidate.composition.placements) {
    if (placement.kind !== CONTENT_KIND.REGION) continue;
    const shape = placement.body.shape as { vertices?: Array<{ x: number; z: number }> } | undefined;
    const vertices = shape?.vertices ?? [];
    const modules = Array.isArray(placement.body.modules) ? placement.body.modules : [];
    for (const rawModule of modules) {
      if (!rawModule || typeof rawModule !== "object") continue;
      const module = rawModule as Record<string, unknown>;
      if (module.type !== "population") continue;
      const moduleId = typeof module.id === "string" ? module.id : "population";
      const config =
        module.config && typeof module.config === "object" ? (module.config as Record<string, unknown>) : {};
      const count = Number(config.count ?? 0);
      const inhabitants = Array.isArray(config.inhabitants) ? config.inhabitants : [];
      for (const rawInhabitant of inhabitants) {
        if (!rawInhabitant || typeof rawInhabitant !== "object") continue;
        const inhabitant = rawInhabitant as Record<string, unknown>;
        const index = Number(inhabitant.index);
        if (!Number.isInteger(index) || index < 0 || index >= count || inhabitant.movement !== "patrol") continue;
        const patrol =
          inhabitant.patrol && typeof inhabitant.patrol === "object"
            ? (inhabitant.patrol as Record<string, unknown>)
            : null;
        const points = Array.isArray(patrol?.points) ? patrol.points : [];
        const path = `placements.region.${placement.key}.population.${moduleId}.inhabitants.${index}.patrol`;
        if (patrol?.enabled !== true || points.length < 2) {
          diagnostics.push({
            code: "compile.population-patrol-incomplete",
            path,
            message: "The inhabitant's patrol needs at least two ordered points.",
            details: { regionKey: placement.key, moduleId, inhabitantIndex: index },
          });
          continue;
        }
        const outside = points.findIndex((point) => {
          if (!point || typeof point !== "object") return true;
          const candidate = point as Record<string, unknown>;
          return (
            typeof candidate.x !== "number" ||
            typeof candidate.z !== "number" ||
            !isPointInRegionPolygon({ x: candidate.x, z: candidate.z }, vertices)
          );
        });
        if (outside >= 0)
          diagnostics.push({
            code: "compile.population-patrol-outside-region",
            path: `${path}.points.${outside}`,
            message: "A patrol point lies outside the Population's Region.",
            details: { regionKey: placement.key, moduleId, inhabitantIndex: index, pointIndex: outside },
          });
      }
    }
  }
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
}
