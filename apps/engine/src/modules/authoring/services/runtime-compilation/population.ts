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

type PatrolVertex = { x: number; z: number };

export function validatePopulationPatrols(candidate: PublishCaptureCandidate): void {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const placement of candidate.composition.placements) {
    if (placement.kind !== CONTENT_KIND.REGION) continue;
    const shape = placement.body.shape as { vertices?: PatrolVertex[] } | undefined;
    const vertices = shape?.vertices ?? [];
    const modules = Array.isArray(placement.body.modules) ? placement.body.modules : [];
    for (const rawModule of modules) {
      const population = populationModuleOf(rawModule);
      if (!population) continue;
      for (const rawInhabitant of population.inhabitants) {
        const diagnostic = inhabitantPatrolDiagnostic(
          placement.key,
          population.moduleId,
          vertices,
          population.count,
          rawInhabitant,
        );
        if (diagnostic) diagnostics.push(diagnostic);
      }
    }
  }
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
}

function populationModuleOf(rawModule: unknown): { moduleId: string; count: number; inhabitants: unknown[] } | null {
  if (!rawModule || typeof rawModule !== "object") return null;
  const module = rawModule as Record<string, unknown>;
  if (module.type !== "population") return null;
  const moduleId = typeof module.id === "string" ? module.id : "population";
  const config = module.config && typeof module.config === "object" ? (module.config as Record<string, unknown>) : {};
  const count = Number(config.count ?? 0);
  const inhabitants = Array.isArray(config.inhabitants) ? config.inhabitants : [];
  return { moduleId, count, inhabitants };
}

function inhabitantPatrolDiagnostic(
  regionKey: string,
  moduleId: string,
  vertices: PatrolVertex[],
  count: number,
  rawInhabitant: unknown,
): AuthoringResourceDiagnostic | null {
  if (!rawInhabitant || typeof rawInhabitant !== "object") return null;
  const inhabitant = rawInhabitant as Record<string, unknown>;
  const index = Number(inhabitant.index);
  if (!Number.isInteger(index) || index < 0 || index >= count || inhabitant.movement !== "patrol") return null;
  const patrol =
    inhabitant.patrol && typeof inhabitant.patrol === "object" ? (inhabitant.patrol as Record<string, unknown>) : null;
  const points = Array.isArray(patrol?.points) ? patrol.points : [];
  const path = `placements.region.${regionKey}.population.${moduleId}.inhabitants.${index}.patrol`;
  if (patrol?.enabled !== true || points.length < 2) {
    return {
      code: "compile.population-patrol-incomplete",
      path,
      message: "The inhabitant's patrol needs at least two ordered points.",
      details: { regionKey, moduleId, inhabitantIndex: index },
    };
  }
  const outside = points.findIndex((point) => !isPatrolPointInside(point, vertices));
  if (outside < 0) return null;
  return {
    code: "compile.population-patrol-outside-region",
    path: `${path}.points.${outside}`,
    message: "A patrol point lies outside the Population's Region.",
    details: { regionKey, moduleId, inhabitantIndex: index, pointIndex: outside },
  };
}

function isPatrolPointInside(point: unknown, vertices: PatrolVertex[]): boolean {
  if (!point || typeof point !== "object") return false;
  const candidate = point as Record<string, unknown>;
  return (
    typeof candidate.x === "number" &&
    typeof candidate.z === "number" &&
    isPointInRegionPolygon({ x: candidate.x, z: candidate.z }, vertices)
  );
}
