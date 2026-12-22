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
import { present } from "engine/shared/present.ts";

export interface CapturedNpcPages {
  components: CaptureComponent[];
  placements: CapturePlacement[];
  programs: CapturedNpcProgram[];
  owners: CapturedNpcProgramOwner[];
  populations: PopulationCaptureRow[];
  diagnostics: AuthoringResourceDiagnostic[];
}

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
    programs: admitted.rows.programs.map((program) => ({
      ...program,
      label: present(labels.get(program.pageId), `label of page ${program.pageId}`),
    })),
    owners: admitted.rows.owners,
    populations: admitted.rows.populations,
    diagnostics: [...checked.flatMap(({ issues }) => issues), ...admitted.diagnostics],
  };
}
