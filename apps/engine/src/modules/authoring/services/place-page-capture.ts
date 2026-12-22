import type { AuthoringResourceDiagnostic, PlacePageBody } from "@apeyron-engineering/shared-types";
import type { CapturePlacement } from "engine/modules/authoring/database/repositories/publish-capture.repository.ts";
import { publishedPlacePages, storedPlaceKeys } from "engine/modules/authoring/domain/place-page-rows.ts";
import type { RegionRow } from "engine/modules/authoring/domain/region-population.ts";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";

/**
 * Place pages as the rows capture reads today (Sprint 155b, decision 4), by `publishedPlacePages`:
 * against the placements already captured — the stored rows and the admitted NPC pages'. Each
 * admitted row becomes a `region` or `world-point` placement at its kind's current version, bound to
 * no library definition, its body written as a stored row's was: what follows capture reads it as it
 * reads that row. The admitted Regions "Senza area" come back as they stand, for the populations
 * waiting for them (Sprint 155c).
 */
export function capturePlacePages(
  pages: readonly PlacePageBody[],
  captured: readonly CapturePlacement[],
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
): { placements: CapturePlacement[]; unplacedRegions: RegionRow[]; diagnostics: AuthoringResourceDiagnostic[] } {
  const published = publishedPlacePages(pages, storedPlaceKeys(captured), kinds, modules);
  return {
    placements: published.rows.map(({ kind, key, label, body }) => ({
      kind,
      key,
      label,
      schemaVersion: kinds.schemaVersionOf(kind),
      definitionId: null,
      body,
    })),
    unplacedRegions: published.unplacedRegions,
    diagnostics: published.diagnostics,
  };
}
