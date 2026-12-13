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

export function flowPageGraphPath(key: string, path: string, nodes?: ExtensionPageNodes): string {
  const match = /^nodes\.([^.]+)(.*)$/.exec(path);
  const source = match && globalFlowPageNode(nodes, match[1]!);
  return source ? `${flowPageNodePath(source)}${match[2]}` : `${key}.${path}`;
}
