import { flowPageNodeSpec, type FlowPageBody } from "../../flow";
import type { BookPageBody } from "../book-pages";
import { nodeFamily, requireNodeFamily } from "../families";
import { required } from "../../required";
import { validateTypedPageGraph } from "../typed-page-graph";

export interface PageConversionIssue {
  code: string;
  path: string;
  message: string;
}
export type PageConversion =
  { ok: true; page: FlowPageBody; changedPaths: string[] } | { ok: false; issues: PageConversionIssue[] };

/**
 * Never call from a reader or save adapter: callers must preflight the complete dataset before
 * persisting any converted document.
 * Refusals return no partially converted page. The input, identities and authored values survive.
 */
export function convertExplicitPage(source: BookPageBody): PageConversion {
  const page = structuredClone(source) as FlowPageBody;
  const changedPaths: string[] = [];
  const issues: PageConversionIssue[] = [];
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  for (const [index, edge] of page.edges.entries()) {
    const from = nodes.get(edge.source);
    const to = nodes.get(edge.target);
    for (const [field, implicit] of [
      ["sourcePort", "out"],
      ["targetPort", "in"],
    ] as const) {
      if (edge[field] === undefined) {
        edge[field] = implicit;
        changedPaths.push(`edges.${index}.${field}`);
      }
    }
    if (
      ["condition", "out"].includes(edge.sourcePort) &&
      from?.nodeType.startsWith("condition.") &&
      from.nodeType !== "condition.gate"
    ) {
      const output = nodeFamily(from.nodeType)?.ports.find(
        (port) => port.direction === "output" && port.kind === "condition",
      );
      if (output && output.id !== edge.sourcePort) {
        edge.sourcePort = output.id;
        changedPaths.push(`edges.${index}.sourcePort`);
      }
    }
    if (edge.targetPort === "condition" && to?.nodeType === "condition.gate") {
      edge.targetPort = "in";
      changedPaths.push(`edges.${index}.targetPort`);
    }
  }
  for (const [index, node] of [...page.nodes].entries()) {
    if (node.nodeType !== "condition.gate" || node.config.condition === null || node.config.condition === undefined)
      continue;
    const connected = page.edges.some(
      (edge) =>
        edge.target === node.id &&
        edge.targetPort === "in" &&
        nodeFamily(nodes.get(edge.source)?.nodeType ?? "")?.ports.some(
          (port) => port.id === edge.sourcePort && port.direction === "output" && port.kind === "condition",
        ),
    );
    if (connected) {
      issues.push({
        code: "conversion.condition-ambiguous",
        path: `nodes.${index}.config.condition`,
        message:
          "The gate has both an inline condition and a connected condition: choose explicitly which one to keep.",
      });
      continue;
    }
    const id = availableId(`${node.id.slice(0, 100)}:predicate`, new Set(page.nodes.map((entry) => entry.id)));
    const edgeId = availableId(`${id}:input`, new Set(page.edges.map((entry) => entry.id)));
    page.nodes.push({
      id,
      nodeType: "condition.comparison",
      config: { condition: node.config.condition },
      x: node.x,
      y: node.y,
    });
    page.edges.push({
      id: edgeId,
      source: id,
      sourcePort: required(
        requireNodeFamily("condition.comparison").ports.find((port) => port.direction === "output"),
        "output port of condition.comparison",
      ).id,
      target: node.id,
      targetPort: "in",
    });
    node.config.condition = null;
    changedPaths.push(
      `nodes.${index}.config.condition`,
      `nodes.${page.nodes.length - 1}`,
      `edges.${page.edges.length - 1}`,
    );
  }
  for (const [index, node] of page.nodes.entries()) {
    const defaults = flowPageNodeSpec(node.nodeType)?.defaultConfig ?? {};
    for (const [key, value] of Object.entries(defaults)) {
      if (Object.hasOwn(node.config, key)) continue;
      node.config[key] = structuredClone(value);
      changedPaths.push(`nodes.${index}.config.${key}`);
    }
  }
  issues.push(
    ...validateTypedPageGraph(page, {
      node: (type) => {
        const family = nodeFamily(type);
        return family && { configIssues: family.schema };
      },
      port: (type, id, direction) =>
        nodeFamily(type)?.ports.find((port) => port.id === id && port.direction === direction),
    }),
  );
  return issues.length ? { ok: false, issues } : { ok: true, page, changedPaths: [...new Set(changedPaths)] };
}

function availableId(stem: string, occupied: ReadonlySet<string>): string {
  let id = stem;
  let suffix = 1;
  while (occupied.has(id)) {
    id = `${stem}:${suffix}`;
    suffix++;
  }
  return id;
}
