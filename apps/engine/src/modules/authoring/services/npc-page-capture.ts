import {
  CONTENT_KIND,
  type AuthoringResourceDiagnostic,
  type CapturedNpcProgram,
  type CapturedNpcProgramOwner,
  type NpcPageBody,
  type PopulationCaptureRow,
} from "@apeyron-engineering/shared-types";
import type {
  CaptureComponent,
  CapturePlacement,
} from "engine/modules/authoring/database/repositories/publish-capture.repository.ts";
import { admitNpcPages, npcPageRowIssues, storedNpcKeys } from "engine/modules/authoring/domain/npc-page-rows.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";

export interface CapturedNpcPages {
  components: CaptureComponent[];
  placements: CapturePlacement[];
  /** Each page's interaction, for the compiler (Sprint 154e-3c). */
  programs: CapturedNpcProgram[];
  /** Each placement's NPC, which runs its page's programs. */
  owners: CapturedNpcProgramOwner[];
  /** The population pages, for capture to write onto their Regions (`withPopulationPages`). */
  populations: PopulationCaptureRow[];
  diagnostics: AuthoringResourceDiagnostic[];
}

/**
 * NPC pages as the rows capture reads today (ADR-0117 §6, Sprint 154b). A page whose rows break the
 * rules today's rows are saved by is left out and reported; the rest are admitted against the stored
 * rows by `admitNpcPages`. Each character becomes an `npc` component and each dialogue a `global-flow`
 * `conversation:<id>` component at its kind's current version — capture projects them as it projects
 * every stored component — and each placement an `npc` placement bound to no library definition.
 */
export function captureNpcPages(
  pages: ReadonlyArray<{ page: NpcPageBody; label: string }>,
  stored: { components: readonly CaptureComponent[]; placements: readonly CapturePlacement[] },
  kinds: ContentKindRegistry,
): CapturedNpcPages {
  if (!pages.length)
    return { components: [], placements: [], programs: [], owners: [], populations: [], diagnostics: [] };
  const checked = pages.map(({ page }) => ({ page, issues: npcPageRowIssues(page, kinds) }));
  const admitted = admitNpcPages(
    checked.filter(({ issues }) => !issues.length).map(({ page }) => page),
    storedNpcKeys({
      componentKeys: stored.components.map((row) => row.key),
      conversationAggregate: stored.components.find((row) => row.key === "server:conversations")?.body,
      placementKeys: stored.placements.map((row) => row.key),
    }),
  );
  const labels = new Map(pages.map(({ page, label }) => [page.pageId, label]));
  const current = (kind: string) => kinds.get(kind).schemaVersion;
  return {
    components: [
      ...admitted.rows.definitions.map((row) => ({
        kind: CONTENT_KIND.NPC,
        schemaVersion: current(CONTENT_KIND.NPC),
        ...row,
      })),
      ...admitted.rows.dialogues.map((row) => ({
        kind: CONTENT_KIND.GLOBAL_FLOW,
        schemaVersion: current(CONTENT_KIND.GLOBAL_FLOW),
        ...row,
      })),
    ],
    placements: admitted.rows.placements.map((row) => ({
      kind: CONTENT_KIND.NPC,
      schemaVersion: current(CONTENT_KIND.NPC),
      definitionId: null,
      ...row,
    })),
    programs: admitted.rows.programs.map((program) => ({ ...program, label: labels.get(program.pageId)! })),
    owners: admitted.rows.owners,
    populations: admitted.rows.populations,
    diagnostics: [...checked.flatMap(({ issues }) => issues), ...admitted.diagnostics],
  };
}
