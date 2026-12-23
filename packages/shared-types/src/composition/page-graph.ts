import {
  flowPageNodeSpecFor,
  validatePageValueReferences,
  type FlowPageBody,
  type FlowPageNode,
  type FlowPortSpec,
} from "../flow";
import { EXTENSION_ENTRY_NODE_TYPE, extensionEntryNodeConfigIssues } from "../flow-extension-node";
import { COMPOSITION_GRAPH_LIMITS } from "./graph-contract";
import type { BookPageBody } from "./book-pages";
import { PROJECTION_STAGES } from "./character-page";
import { nodeFamily } from "./families";
import { projectNpcNodes } from "./npc-page";
import { projectPlaceNodes } from "./place-page";
import { validateTypedPageGraph } from "./typed-page-graph";

export interface CompositionPageIssue {
  code: string;
  path: string;
  message: string;
}

export function compositionPagePort(
  type: string,
  storedId: string | undefined,
  direction: FlowPortSpec["direction"],
  node: FlowPageNode,
): FlowPortSpec | undefined {
  const ports = type === EXTENSION_ENTRY_NODE_TYPE ? flowPageNodeSpecFor(node)?.ports : nodeFamily(type)?.ports;
  const id = storedId ?? (direction === "output" ? "out" : "in");
  const declared = ports?.find((port) => port.id === id && port.direction === direction);
  if (declared) return declared;
  if (
    type.startsWith("condition.") &&
    type !== "condition.gate" &&
    direction === "output" &&
    ["out", "condition"].includes(id)
  )
    return ports?.find((port) => port.kind === "condition" && port.direction === direction);
  if (type === "condition.gate" && direction === "input" && id === "condition")
    return { id: "condition", label: "Condition", direction, kind: "condition", valueType: "boolean" };
  return undefined;
}

/** The issues of the page as a graph: its nodes, ports and connections, before what its entities project to. */
export function compositionGraphIssues(page: BookPageBody): CompositionPageIssue[] {
  return validateTypedPageGraph(
    page as FlowPageBody,
    {
      node: (type) => {
        if (type === EXTENSION_ENTRY_NODE_TYPE) return { configIssues: extensionEntryNodeConfigIssues };
        const family = nodeFamily(type);
        return family && { configIssues: family.schema };
      },
      port: compositionPagePort,
      validateReferences: (body, nodes, outgoing, diagnostics) =>
        validatePageValueReferences(body, nodes, outgoing, diagnostics, true),
    },
    COMPOSITION_GRAPH_LIMITS,
  );
}

interface PageProjection {
  /** How far the projection got: the index of the stage it stopped at, or the number of stages when it went through. */
  reached: number;
  issues: CompositionPageIssue[];
}

function projectionsOf(page: BookPageBody): PageProjection[] {
  return [projectNpcNodes([page]), projectPlaceNodes([page])].map((projection) =>
    projection.ok
      ? { reached: PROJECTION_STAGES.length, issues: [] }
      : {
          reached: PROJECTION_STAGES.indexOf(projection.stage),
          issues: projection.issues.map((issue) => ({
            ...issue,
            path: issue.path.replace(`pages.${page.pageId}.`, ""),
          })),
        },
  );
}

export function validateCompositionPage(page: BookPageBody): CompositionPageIssue[] {
  const issues = compositionGraphIssues(page);
  return issues.length ? issues : projectionsOf(page).flatMap((projection) => projection.issues);
}

type IssueKey = (issue: CompositionPageIssue) => string;

const messageKey: IssueKey = (issue) => `${issue.code}\0${issue.message}`;

/** Tells the same message on two nodes apart, by the node's id: its index changes when another node is removed. */
function nodeKey(page: BookPageBody): IssueKey {
  return (issue) => {
    const index = /^nodes\.(\d+)/.exec(issue.path)?.[1];
    return `${messageKey(issue)}\0${index === undefined ? "" : page.nodes[Number(index)]?.id}`;
  };
}

function issuesBeyond(knownKeys: readonly string[], after: readonly CompositionPageIssue[], keyOf: IssueKey) {
  const known = new Map<string, number>();
  for (const key of knownKeys) known.set(key, (known.get(key) ?? 0) + 1);
  return after.filter((issue) => {
    const left = known.get(keyOf(issue)) ?? 0;
    known.set(keyOf(issue), left - 1);
    return left <= 0;
  });
}

/** Counts loops once: how many the walk reports depends on the node order. */
function graphIssuesOf(page: BookPageBody): CompositionPageIssue[] {
  const issues = compositionGraphIssues(page);
  const loop = issues.find((issue) => issue.code === "graph-cycle-detected");
  return issues.filter((issue) => issue === loop || issue.code !== "graph-cycle-detected");
}

function gainsConnection(page: BookPageBody, next: BookPageBody): boolean {
  const joined = new Set(page.edges.map((edge) => `${edge.source}\0${edge.target}`));
  return next.edges.some((edge) => !joined.has(`${edge.source}\0${edge.target}`));
}

/**
 * Finds the issues a next version of `page` has and `page` did not, so a page that already has an issue can still be
 * edited and repaired. Graph issues are matched by message, since an edit may move the connection they name, and
 * projection issues by node too. Some issues hide others, and an edit that uncovers those has not introduced them:
 * a projection reports one stage at a time, and the length of a path is not measured past a loop.
 */
export function introducedPageIssues(page: BookPageBody): (next: BookPageBody) => CompositionPageIssue[] {
  const graphBefore = graphIssuesOf(page).map(messageKey);
  const projectedBefore = projectionsOf(page);
  const keysBefore = projectedBefore.map(({ issues }) => issues.map(nodeKey(page)));
  return (next) => {
    const introduced = issuesBeyond(graphBefore, graphIssuesOf(next), messageKey).filter(
      (issue) => issue.code !== "graph-depth-exceeded" || gainsConnection(page, next),
    );
    if (introduced.length) return introduced;
    return projectionsOf(next).flatMap(({ reached, issues }, index) =>
      reached > (projectedBefore[index]?.reached ?? 0)
        ? []
        : issuesBeyond(keysBefore[index] ?? [], issues, nodeKey(next)),
    );
  };
}
