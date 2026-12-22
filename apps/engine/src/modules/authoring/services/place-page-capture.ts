import type { AuthoringResourceDiagnostic, PlacePageBody } from "@apeyron-engineering/shared-types";
import type { CapturePlacement } from "engine/modules/authoring/database/repositories/publish-capture.repository.ts";
import { publishedPlacePages, storedPlaceKeys } from "engine/modules/authoring/domain/place-page-rows.ts";
import type { RegionRow } from "engine/modules/authoring/domain/region-population.ts";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";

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
