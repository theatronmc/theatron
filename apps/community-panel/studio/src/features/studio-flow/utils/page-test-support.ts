import {
  flowPageNodeSpec,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";

export function node(id: string, nodeType: string, label?: string): FlowPageNode {
  const config = structuredClone({ ...flowPageNodeSpec(nodeType)?.defaultConfig });
  return { id, nodeType, x: 0, y: 0, config: label ? { ...config, label } : config };
}

export function link(source: string, target: string): FlowPageEdge {
  return { id: `${source}-${target}`, source, sourcePort: "out", target, targetPort: "in" };
}

export function pageOf(nodes: FlowPageNode[], edges: FlowPageEdge[] = []): FlowPageBody {
  return { schemaVersion: 1, pageId: "page", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges };
}
