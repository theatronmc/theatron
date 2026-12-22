import { sameExtensionType } from "../extensions/manifest-validation";
import type { FlowPortSpec } from "../flow";

export const FLOW_BOOK_CANVAS_LIMITS = {
  totalNodes: 4096,
  totalReferences: 8192,
  nodes: 256,
  edges: 512,
  /** Maximum nodes on a directed Page-edge path; disconnected drafts count too. */
  graphDepth: 128,
  coordinate: 100_000,
  minZoom: 0.1,
  maxZoom: 4,
} as const;

export const COMPOSITION_GRAPH_LIMITS = {
  nodes: FLOW_BOOK_CANVAS_LIMITS.nodes,
  edges: FLOW_BOOK_CANVAS_LIMITS.edges,
  totalNodes: 16384,
  totalReferences: 20480,
} as const;

export function canConnectFlowPorts(source: FlowPortSpec | undefined, target: FlowPortSpec | undefined): boolean {
  if (!source || !target || source.direction !== "output" || target.direction !== "input") return false;
  const mixedGateInput = target.acceptsCondition === true && source.kind === "condition";
  if (source.kind !== target.kind && !mixedGateInput) return false;
  if (mixedGateInput) return source.valueType === "boolean" || source.valueType === "any";
  if (source.extensionType || target.extensionType) {
    return (
      !!source.extensionType && !!target.extensionType && sameExtensionType(source.extensionType, target.extensionType)
    );
  }
  return source.valueType === target.valueType || source.valueType === "any" || target.valueType === "any";
}

export const FLOW_EDGE_WAIT_DEFAULT_SECONDS = 0;
export const FLOW_EDGE_WAIT_MAX_SECONDS = 300;
export function flowEdgeWaitSeconds(edge: { waitSeconds?: number }): number {
  return edge.waitSeconds === undefined ? 0 : edge.waitSeconds;
}
export function flowEdgeWaitIssue(edge: { waitSeconds?: number }): string | null {
  const seconds = flowEdgeWaitSeconds(edge);
  return Number.isInteger(seconds) && seconds >= 0 && seconds <= FLOW_EDGE_WAIT_MAX_SECONDS
    ? null
    : `The wait must be an integer between 0 and ${FLOW_EDGE_WAIT_MAX_SECONDS} seconds.`;
}
