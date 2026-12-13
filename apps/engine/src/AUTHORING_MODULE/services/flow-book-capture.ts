import {
  CONTENT_KIND,
  compileQuestCompletionPlans,
  compileGlobalGameplayFlowBook,
  inspectFlowBookGraph,
  partitionBookPages,
  gameplayPageContribution,
  type AuthoringResourceDiagnostic,
  type BookPageBody,
  type CapturedFlowBook,
  type FlowBookBody,
  type NpcPageBody,
  type PlacePageBody,
} from "@apeyron-engineering/shared-types";
import type { CompositionComponent } from "../database/entities/composition-component.entity.ts";
import type { ContentKindRegistry } from "../schemas/content-kind.registry.ts";

/**
 * Validates the complete captured authority before projecting any runtime content. No I/O. The
 * gameplay pages compile into the captured Flow Book; the valid character pages come back beside it
 * for capture to project into its rows: the NPC pages with their labels (Sprint 154b), the place
 * pages (Sprint 155b).
 */
export function captureFlowBook(
  components: CompositionComponent[],
  kinds: ContentKindRegistry,
): {
  flowBook?: CapturedFlowBook;
  npcPages: Array<{ page: NpcPageBody; label: string }>;
  placePages: PlacePageBody[];
  diagnostics: AuthoringResourceDiagnostic[];
} {
  const books = components.filter((row) => row.kind === CONTENT_KIND.FLOW_BOOK);
  const pageRows = components.filter(
    (row) => row.kind === CONTENT_KIND.FLOW_PAGE,
  );
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const issue = (
    path: string,
    message: string,
    details: Record<string, unknown> = {},
  ) =>
    diagnostics.push({
      code: "flow-book.membership-invalid",
      path,
      message,
      details,
    });
  if (books.length === 0 && pageRows.length === 0) return { npcPages: [], placePages: [], diagnostics };
  if (books.length !== 1 || books[0]!.key !== "server:flow-book") {
    issue("flowBook", "The Composition must contain exactly one Flow Book.");
    return { npcPages: [], placePages: [], diagnostics };
  }
  const parse = (row: CompositionComponent) => {
    const spec = kinds.get(row.kind);
    const body = row.body;
    const result = spec.schema.safeParse(body);
    if (
      !kinds.supportsStoredVersion(row.kind, row.schemaVersion) ||
      !result.success
    ) {
      const root =
        row.kind === CONTENT_KIND.FLOW_PAGE
          ? `pages.${row.key.slice("flow-page:".length)}`
          : "flowBook";
      if (!result.success)
        for (const invalid of result.error.issues) {
          const path = invalid.path.map(String);
          if (
            (path[0] === "nodes" || path[0] === "edges") &&
            /^\d+$/.test(path[1] ?? "")
          ) {
            const entries = body[path[0]];
            if (
              Array.isArray(entries) &&
              typeof entries[Number(path[1])]?.id === "string"
            )
              path[1] = entries[Number(path[1])].id;
          }
          diagnostics.push({
            code: "flow-book.schema-invalid",
            path: [root, ...path].join("."),
            message: invalid.message,
            details: { componentKey: row.key, pageId: body.pageId },
          });
        }
      else
        diagnostics.push({
          code: "flow-book.schema-version-unsupported",
          path: root,
          message: "Unsupported Flow Book version.",
          details: { componentKey: row.key, schemaVersion: row.schemaVersion },
        });
      return null;
    }
    return result.data;
  };
  const book = parse(books[0]!) as FlowBookBody | null;
  if (!book) return { npcPages: [], placePages: [], diagnostics };
  const pages: BookPageBody[] = [];
  const labels = new Map<string, string>();
  for (const row of pageRows) {
    const page = parse(row) as BookPageBody | null;
    if (!page) continue;
    labels.set(page.pageId, row.label);
    if (
      row.key !== `flow-page:${page.pageId}` ||
      !book.pages.some((entry) => entry.id === page.pageId)
    )
      issue(
        `pages.${row.key.slice("flow-page:".length)}`,
        "The Flow Page is not in the Book's index.",
        { componentKey: row.key, pageId: page.pageId },
      );
    if (pages.some((entry) => entry.pageId === page.pageId))
      issue(`pages.${page.pageId}`, "The Flow Page appears more than once.", {
        pageId: page.pageId,
      });
    pages.push(page);
  }
  const inspection = inspectFlowBookGraph(book, pages, components);
  diagnostics.push(...inspection.diagnostics);
  // Each module traverses its own roots; page membership never selects a compiler.
  const { flowPages, npcPages, placePages } = partitionBookPages(pages);
  const gameplayPages = flowPages.flatMap((page) => { const contribution = gameplayPageContribution(page); return contribution ? [contribution] : []; });
  const globalCompilation = compileGlobalGameplayFlowBook(book, flowPages, { inspection });
  diagnostics.push(...globalCompilation.diagnostics);
  const completionCompilation = compileQuestCompletionPlans(book, flowPages);
  diagnostics.push(...completionCompilation.diagnostics);
  const requiredCapabilities = [...new Set([
    ...globalCompilation.requiredCapabilities,
    ...completionCompilation.requiredCapabilities,
  ])].sort((a, b) => a.localeCompare(b));
  const variableKeys = new Set(
    inspection.variableUsages.map((usage) => usage.variableKey),
  );
  return {
    diagnostics,
    npcPages: npcPages.map((page) => ({ page, label: labels.get(page.pageId)! })),
    placePages,
    flowBook: {
      schemaVersion: 2,
      executable: (globalCompilation.executable || completionCompilation.executable) && diagnostics.length === 0,
      chapters: book.chapters.map(({ id, label }) => ({ id, label })),
      pages: book.pages.filter(({ id }) => gameplayPages.some((page) => page.pageId === id)).map(({ id, label, chapterId }) => {
        const page = gameplayPages.find((page) => page.pageId === id);
        return {
          id,
          label,
          chapterId,
          nodes: [...(page?.nodes ?? [])]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map(({ id, nodeType, config }) => ({ id, nodeType, config })),
          edges: [...(page?.edges ?? [])]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map(({ id, source, sourcePort, target, targetPort, waitSeconds }) => ({
              id,
              source,
              sourcePort,
              target,
              targetPort,
              ...(waitSeconds ? { waitSeconds } : {}),
            })),
        };
      }),
      variables: components
        .filter(
          (row) =>
            row.kind === CONTENT_KIND.VARIABLE && variableKeys.has(row.key),
        )
        .map(({ key, schemaVersion, body }) => ({ key, schemaVersion, body }))
        .sort((a, b) => a.key.localeCompare(b.key)),
      ...(globalCompilation.graphs.length > 0 ? { compiledGraphs: globalCompilation.graphs } : {}),
      ...(completionCompilation.plans.length > 0 ? { completionPlans: completionCompilation.plans } : {}),
      ...(requiredCapabilities.length > 0
        ? { requiredCapabilities }
        : {}),
    },
  };
}
