import {
  CONTENT_KIND,
  NPC_CHAPTER,
  bookWithChapterPage,
  newPopulationPage,
  withCrowdInhabitant,
  type FlowBookBody,
  type NpcPageBody,
  type NpcPageSummary,
} from "@apeyron-engineering/shared-types";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/types/save-unit-contract";

export interface PopulationRegion {
  key: string;
  label: string;
  populations: number;
}

/** Includes the module name when the Region has multiple population modules. */
export function populationPageLabel(region: Pick<PopulationRegion, "label" | "populations">, moduleId: string): string {
  const moduleSuffix = region.populations > 1 ? ` · ${moduleId}` : "";
  return `Population · ${region.label}${moduleSuffix}`;
}

export function populationPageOf(
  pages: readonly NpcPageSummary[] | undefined,
  region: string,
  module: string,
): NpcPageSummary | undefined {
  return pages?.find((page) => page.population?.region === region && page.population.module === module);
}

/** Insert the page and update or create its Flow Book atomically. */
export function populationPageSaveInput(input: {
  book: { id: string; lockVersion: number; body: FlowBookBody } | null;
  pageId: string;
  label: string;
  region: string;
  module: string;
  newId: () => string;
  inhabitant?: { index: number; profile: Record<string, unknown> } | null;
}): CompositionSaveUnitInput {
  const { book, pageId, label, region, module, newId, inhabitant } = input;
  const body = bookWithChapterPage(book?.body, NPC_CHAPTER, { id: pageId, label }, newId);
  const created: NpcPageBody = { schemaVersion: 1, pageId, ...newPopulationPage({ label, region, module, newId }) };
  const page = {
    kind: CONTENT_KIND.FLOW_PAGE,
    key: `flow-page:${pageId}`,
    label,
    schemaVersion: 1,
    body: inhabitant ? withCrowdInhabitant(created, inhabitant.index, inhabitant.profile) : created,
  };
  return {
    unit: { type: "flow-book", resourceKey: "server:flow-book" },
    createComponents: book
      ? [page]
      : [{ kind: CONTENT_KIND.FLOW_BOOK, key: "server:flow-book", label: "Flow Book", schemaVersion: 1, body }, page],
    updateComponents: book
      ? [{ id: book.id, input: { expectedLockVersion: book.lockVersion, schemaVersion: 1, body } }]
      : [],
    deleteComponents: [],
    createPlacements: [],
    updatePlacements: [],
    deletePlacements: [],
  };
}
