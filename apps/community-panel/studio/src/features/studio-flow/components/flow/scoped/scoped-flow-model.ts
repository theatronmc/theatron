import { type CSSProperties } from "react";
import { type Edge, type Node } from "@xyflow/react";
import {
  flowContextKeys,
  type FlowNodeCategory,
  type FlowNodeSpec,
  type FlowVocabulary,
  type ScopedFlow,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";
import { type PlaceholderChip } from "@/features/studio-flow/components/flow/placeholder-chips";
import { reactFlowWaitData } from "@/features/studio-flow/components/flow/flow-wait-edge";

export interface FlowNodeData {
  nodeType: string;
  label: string;
  hint: string;
  category: FlowNodeCategory;
  ports?: FlowNodeSpec["ports"];
  config: Record<string, unknown>;
  start: boolean;
  incomplete: boolean;
}

export interface FlowDestinationOption {
  kind: "world-point" | "spawn";
  key: string;
  label: string;
}

export function scopedHandleColor(portId: string, siblings: number): CSSProperties | undefined {
  if (siblings < 2) return undefined;
  const color = portId === "else" || portId === "error" ? "var(--destructive)" : "var(--status-online)";
  return { "--flow-handle-color": color } as CSSProperties;
}

export const SCOPED_NODE_WIDTH_PX = 352;

export const scopedEdgeOptions = {
  type: "wait",
  animated: true,
  markerEnd: { type: "arrowclosed" as const, color: "var(--primary)" },
  style: { stroke: "var(--primary)", strokeWidth: 2.5 },
} satisfies Partial<Edge>;

export function numberConfig(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A scoped Flow text field offers `{player}` and, on an NPC page, `{npc}`; other keys stay typeable. */
export function scopedFlowTextChips(vocabulary: FlowVocabulary): PlaceholderChip[] {
  return flowContextKeys(vocabulary)
    .filter((key) => key === "player" || key === "npc")
    .map((key) => ({ token: `{${key}}` }));
}

export function toReactNode(node: ScopedFlowNode, specByType: Map<string, FlowNodeSpec>, issues: Set<string>): Node {
  const spec = specByType.get(node.nodeType);
  return {
    id: node.id,
    type: "scoped",
    position: { x: node.x, y: node.y },
    deletable: node.deletable !== false,
    data: {
      nodeType: node.nodeType,
      label: spec?.label ?? node.nodeType,
      hint: spec?.hint ?? "",
      category: spec?.category ?? "action",
      ports: spec?.ports,
      config: node.config,
      start: node.start === true || node.deletable === false,
      incomplete: issues.has(node.id),
    } satisfies FlowNodeData,
  };
}

export function fromReactNode(node: Node): ScopedFlowNode {
  const data = node.data as unknown as FlowNodeData;
  return {
    id: node.id,
    nodeType: data.nodeType,
    config: data.config,
    x: node.position.x,
    y: node.position.y,
    ...(data.start ? { start: true, deletable: false } : {}),
  };
}

export function toReactEdge(
  edge: ScopedFlow["edges"][number],
  onWaitChange: (edgeId: string, waitSeconds: number) => void,
  conditionLabel: string,
): Edge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourcePort ?? "out",
    targetHandle: edge.targetPort === "condition" ? "in" : (edge.targetPort ?? "in"),
    data: {
      ...reactFlowWaitData(edge, onWaitChange),
      ...(edge.targetPort === "condition" ? { targetPort: "condition" } : {}),
    },
    ...scopedEdgeOptions,
    ...(edge.targetPort === "condition" ? { type: "smoothstep", label: conditionLabel } : {}),
  };
}

export function fromReactEdge(edge: Edge): ScopedFlow["edges"][number] {
  const waitSeconds = typeof edge.data?.waitSeconds === "number" ? edge.data.waitSeconds : 0;
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourcePort: edge.sourceHandle ?? undefined,
    targetPort: edge.data?.targetPort === "condition" ? "condition" : (edge.targetHandle ?? undefined),
    waitSeconds,
  };
}

export function flowOf(nodes: Node[], edges: Edge[]): ScopedFlow {
  return {
    schemaVersion: 1,
    nodes: nodes.map(fromReactNode),
    edges: edges.map(fromReactEdge),
  };
}
