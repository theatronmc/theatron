import type { AuthoringResourceDiagnostic } from "../authoring";
import { flowPageNodeSpec, type FlowPageBody } from "../flow";
import { projectFlowQuests } from "../quest-flow";
import { compileQuestCompletionPlans } from "../quest-completion-plan";
import type { BookPageBody } from "./book-pages";
import { nodeFamily } from "./families";

/**
 * Something that keeps a saved page from working in the game. Saving still succeeds — a Working
 * Draft may be unfinished — so this is feedback for the author, not a validation error.
 */
export interface PageAuthoringIssue {
  code: string;
  pageId: string;
  nodeId: string;
  nodeLabel: string;
  /** Where the fix belongs: an input port id, or a `config.*` path. */
  field: string;
  message: string;
}

export const PAGE_AUTHORING_ISSUES_MAX = 50;

/**
 * What still keeps the given pages from working in the game: every required input left
 * unconnected, every required reference left empty, what follows a Quest's completion that
 * publication would refuse, and the Quest compiler's diagnostics for each Quest with a node on
 * those pages. Publication refuses the same Quests; this says so while the
 * author — a member, an MCP client or Quentin — is still writing.
 */
export function pageAuthoringIssues(pages: readonly BookPageBody[], pageIds: readonly string[]): PageAuthoringIssue[] {
  const touched = new Set(pageIds);
  // An NPC or place page's interaction edges may imply their ports; name them as the graph reads them.
  const semantic = pages.map((page) => ({
    ...page,
    edges: page.edges.map((edge) => ({
      ...edge,
      sourcePort: edge.sourcePort ?? "out",
      targetPort: edge.targetPort ?? "in",
    })),
  })) as FlowPageBody[];
  const nodes = new Map(semantic.flatMap((page) => page.nodes.map((node) => [node.id, node] as const)));
  const label = (nodeId: string) => {
    const node = nodes.get(nodeId);
    const value = node?.config.label;
    return typeof value === "string" && value.trim() ? value.trim() : (node?.nodeType ?? nodeId);
  };
  const issues: PageAuthoringIssue[] = [];
  const seen = new Set<string>();
  const add = (issue: PageAuthoringIssue) => {
    const key = `${issue.pageId}:${issue.nodeId}:${issue.field}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push(issue);
  };

  for (const page of semantic) {
    if (!touched.has(page.pageId)) continue;
    for (const node of page.nodes) {
      for (const issue of nodeAuthoringIssues(page, node, label(node.id))) add(issue);
    }
  }
  for (const issue of questAuthoringIssues(semantic, touched, label)) add(issue);
  return issues.slice(0, PAGE_AUTHORING_ISSUES_MAX);
}

function nodeAuthoringIssues(page: FlowPageBody, node: FlowPageBody["nodes"][number], name: string) {
  const issues: PageAuthoringIssue[] = [];
  for (const port of nodeFamily(node.nodeType)?.ports ?? []) {
    if (port.direction !== "input" || !port.required) continue;
    if (page.edges.some((edge) => edge.target === node.id && edge.targetPort === port.id)) continue;
    issues.push({
      code: "page.input-unconnected",
      pageId: page.pageId,
      nodeId: node.id,
      nodeLabel: name,
      field: port.id,
      message: `Connect «${port.label}» on «${name}»: without it, the node does not work in the game.`,
    });
  }
  for (const input of flowPageNodeSpec(node.nodeType)?.referenceInputs ?? []) {
    const value = node.config[input.configKey];
    if (!input.required || (typeof value === "string" && value)) continue;
    issues.push({
      code: "page.reference-missing",
      pageId: page.pageId,
      nodeId: node.id,
      nodeLabel: name,
      field: `config.${input.configKey}`,
      message: `Scegli «${input.label}» per «${name}».`,
    });
  }
  return issues;
}

function questAuthoringIssues(
  semantic: FlowPageBody[],
  touched: ReadonlySet<string>,
  label: (nodeId: string) => string,
) {
  const issues: PageAuthoringIssue[] = [];
  // What follows a Quest's completion is judged as publication judges it: its completion plan, which
  // takes messages, items, variables and branches. Without the plans the projection falls back to the
  // guided editor's reward-only chain and reported every such action as broken, though it publishes.
  const book = {
    schemaVersion: 1 as const,
    chapters: [],
    pages: semantic.map((page) => ({ id: page.pageId, label: page.pageId, chapterId: null })),
  };
  const completion = compileQuestCompletionPlans(book, semantic);
  for (const diagnostic of completion.diagnostics) {
    // Some of the plan's paths name the page without the `pages.` root.
    const location = diagnosticLocation(
      diagnostic.path.startsWith("pages.") ? diagnostic : { ...diagnostic, path: `pages.${diagnostic.path}` },
    );
    if (!location || !touched.has(location.pageId)) continue;
    issues.push({ code: diagnostic.code, ...location, nodeLabel: label(location.nodeId), message: diagnostic.message });
  }
  for (const quest of projectFlowQuests(semantic, [], completion.plans)) {
    for (const diagnostic of quest.diagnostics) {
      const location = diagnosticLocation(diagnostic) ?? { pageId: quest.pageId, nodeId: quest.nodeId, field: "" };
      if (!touched.has(location.pageId) && !touched.has(quest.pageId)) continue;
      issues.push({
        code: diagnostic.code,
        ...location,
        nodeLabel: label(location.nodeId),
        message: diagnostic.message,
      });
    }
  }
  return issues;
}

/** A compiler diagnostic's page, node and field: from its details when present, else its path. */
function diagnosticLocation(
  diagnostic: AuthoringResourceDiagnostic,
): { pageId: string; nodeId: string; field: string } | null {
  const details = diagnostic.details as { pageId?: unknown; nodeId?: unknown } | undefined;
  if (typeof details?.pageId === "string" && typeof details.nodeId === "string") {
    const prefix = `pages.${details.pageId}.nodes.${details.nodeId}.`;
    return {
      pageId: details.pageId,
      nodeId: details.nodeId,
      field: diagnostic.path.startsWith(prefix) ? diagnostic.path.slice(prefix.length) : "",
    };
  }
  const match = /^pages\.([^.]+)\.nodes\.([^.]+)(?:\.(.+))?$/.exec(diagnostic.path);
  const [pageId, nodeId, field] = [match?.[1], match?.[2], match?.[3]];
  return pageId !== undefined && nodeId !== undefined ? { pageId, nodeId, field: field ?? "" } : null;
}
