import type { ExtensionEntryNodeConfig } from "@apeyron-engineering/shared-types";

export interface ExtensionPageNodeSource {
  pageId: string;
  nodeId: string;
  label: string;
  node: ExtensionEntryNodeConfig;
}

/** Maps compiled graph node IDs back to saved Flow Page nodes. */
export type ExtensionPageNodes = Record<string, ExtensionPageNodeSource>;

export function flowPageNodePath({ pageId, nodeId }: ExtensionPageNodeSource): string {
  return `pages.${pageId}.nodes.${nodeId}`;
}

export function flowPageNodeDetails(source: ExtensionPageNodeSource) {
  return {
    sourcePageId: source.pageId,
    sourcePageLabel: source.label,
    sourceNodeId: source.nodeId,
    sourceNodeLabel: source.node.label,
  };
}

export function globalFlowPageNode(nodes: ExtensionPageNodes | undefined, graphNodeId: string) {
  return nodes && Object.hasOwn(nodes, graphNodeId) ? nodes[graphNodeId] : undefined;
}

const GRAPH_NODE_PREFIX = "nodes.";
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/;

function splitGraphNodePath(path: string): { graphNodeId: string; rest: string } | null {
  if (!path.startsWith(GRAPH_NODE_PREFIX)) return null;
  const separator = path.indexOf(".", GRAPH_NODE_PREFIX.length);
  const idEnd = separator === -1 ? path.length : separator;
  if (idEnd === GRAPH_NODE_PREFIX.length) return null;
  const rest = path.slice(idEnd);
  if (LINE_TERMINATOR.test(rest)) return null;
  return { graphNodeId: path.slice(GRAPH_NODE_PREFIX.length, idEnd), rest };
}

export function flowPageGraphPath(key: string, path: string, nodes?: ExtensionPageNodes): string {
  const match = splitGraphNodePath(path);
  const source = match && globalFlowPageNode(nodes, match.graphNodeId);
  return source ? `${flowPageNodePath(source)}${match.rest}` : `${key}.${path}`;
}
