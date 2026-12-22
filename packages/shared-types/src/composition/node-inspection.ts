import { type FlowPageNode } from "../flow";
import type { BookPageBody } from "./book-pages";
import { configPathValue } from "./node-identity";
import { nodeFamily } from "./families";
import { validateCompositionPage } from "./page-graph";

/** A compact node identity; listing never copies authored configuration or embedded assets. */
export function summarizeCompositionNode(node: FlowPageNode) {
  const family = nodeFamily(node.nodeType);
  return {
    id: node.id,
    nodeType: node.nodeType,
    label: typeof node.config.label === "string" ? node.config.label : node.nodeType,
    x: node.x,
    y: node.y,
    stableKeys: (
      family?.identities.flatMap((identity) => [...identity.fields, ...(identity.optionalFields ?? [])]) ?? []
    ).flatMap((field) => {
      const value = configPathValue(node.config, field);
      return typeof value === "string" ? [{ field, key: value }] : [];
    }),
  };
}

/** Inspect one node and its incident edges without exposing unrelated node configurations. */
export function inspectCompositionNode(page: BookPageBody, nodeId: string) {
  const index = page.nodes.findIndex((node) => node.id === nodeId);
  if (index < 0) return null;
  const node = page.nodes[index]!;
  const family = nodeFamily(node.nodeType);
  const incident = page.edges.flatMap((edge, index) =>
    edge.source === nodeId || edge.target === nodeId ? [{ edge, index }] : [],
  );
  const paths = [`nodes.${index}`, ...incident.map(({ index }) => `edges.${index}`)];
  return {
    node: structuredClone(node),
    edges: structuredClone(incident.map(({ edge }) => edge)),
    contract: family
      ? {
          ports: family.ports,
          presentation: family.presentation,
          portability: family.portability,
          requirements: family.requirements,
          stableKeyFields: family.identities.flatMap((identity) => [
            ...identity.fields,
            ...(identity.optionalFields ?? []),
          ]),
          identities: family.identities,
          references: family.references,
          defaults: family.defaultConfig,
        }
      : null,
    diagnostics: validateCompositionPage(page).filter((issue) =>
      paths.some((path) => issue.path === path || issue.path.startsWith(`${path}.`)),
    ),
  };
}

export type CompositionNodeSummary = ReturnType<typeof summarizeCompositionNode>;
export type CompositionNodeInspection = NonNullable<ReturnType<typeof inspectCompositionNode>>;
