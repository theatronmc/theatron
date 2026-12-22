import { flowPageNodeSpecFor, validatePageValueReferences, type FlowPageBody } from "../flow";
import { EXTENSION_ENTRY_NODE_TYPE, extensionEntryNodeConfigIssues } from "../flow-extension-node";
import { COMPOSITION_GRAPH_LIMITS } from "./graph-contract";
import type { BookPageBody } from "./book-pages";
import { nodeFamily } from "./families";
import { projectNpcNodes } from "./npc-page";
import { projectPlaceNodes } from "./place-page";
import { validateTypedPageGraph } from "./typed-page-graph";

export interface CompositionPageIssue {
  code: string;
  path: string;
  message: string;
}

/** One structural contract and independent module contributions, regardless of page contents. */
export function validateCompositionPage(page: BookPageBody): CompositionPageIssue[] {
  const issues: CompositionPageIssue[] = validateTypedPageGraph(
    page as FlowPageBody,
    {
      node: (type) => {
        if (type === EXTENSION_ENTRY_NODE_TYPE) return { configIssues: extensionEntryNodeConfigIssues };
        const family = nodeFamily(type);
        return family && { configIssues: family.schema };
      },
      port: (type, storedId, direction, node) => {
        const ports = type === EXTENSION_ENTRY_NODE_TYPE ? flowPageNodeSpecFor(node)?.ports : nodeFamily(type)?.ports;
        const id = storedId ?? (direction === "output" ? "out" : "in");
        const declared = ports?.find((port) => port.id === id && port.direction === direction);
        if (declared) return declared;
        // Existing documents retain their wire names until explicit data conversion. No content
        // is rewritten at read/save, and the allowance does not depend on a page classifier.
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
      },
      validateReferences: (body, nodes, outgoing, diagnostics) =>
        validatePageValueReferences(body, nodes, outgoing, diagnostics, true),
    },
    COMPOSITION_GRAPH_LIMITS,
  );
  if (issues.length) return issues;
  for (const projection of [projectNpcNodes([page]), projectPlaceNodes([page])]) {
    if (projection.ok) continue;
    for (const issue of projection.issues)
      issues.push({ ...issue, path: issue.path.replace(`pages.${page.pageId}.`, "") });
  }
  return issues;
}
