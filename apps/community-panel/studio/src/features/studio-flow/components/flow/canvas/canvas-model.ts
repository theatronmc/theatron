import { flowPageNodeSpecFor } from "@apeyron-engineering/shared-types";
import { flowNodeSpecForEditor } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { type Node } from "@xyflow/react";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import {
  FLOW_BOOK_CANVAS_LIMITS,
  type FlowPageBody,
  type FlowPageNode,
  type FlowPortKind,
  type FlowBookNodeIndexEntry,
} from "@apeyron-engineering/shared-types";
import { isCanvasNode } from "@/features/studio-flow/components/flow/page-dialogues";

export type PageCanvasNode = Node<{ node: FlowPageNode; sequenceLabel?: string; summary?: string }>;

export const PORT_COLOR: Record<FlowPortKind, string> = {
  execution: "var(--primary)",
  condition: "var(--status-warning)",
  data: "var(--status-online)",
};

// Match the card width before React Flow measures it.
export const NODE_CARD_WIDTH_PX = 288;

export const TOUR_ZOOM = 1.5;

/** Display the saved NPC-to-placement binding as a non-connectable handle. */
export const STANDING_HANDLE = "standing";

export function toReactNodes(nodes: FlowPageNode[]): PageCanvasNode[] {
  return nodes.filter(isCanvasNode).map(toReactNode);
}

export function toReactNode(node: FlowPageNode): PageCanvasNode {
  const type = node.nodeType === "npc" || node.nodeType === "placement" ? node.nodeType : "page";
  return { id: node.id, type, position: { x: node.x, y: node.y }, data: { node } };
}

export function clampCoordinate(value: number): number {
  return Math.max(-FLOW_BOOK_CANVAS_LIMITS.coordinate, Math.min(FLOW_BOOK_CANVAS_LIMITS.coordinate, value));
}

export interface FlowPageCanvasProps {
  compositionId?: string;
  serverId?: string;
  storyResources?: StoryAuthoringResource[];
  onStageStoryResource?: (resource: PendingStoryResource) => void;
  page: FlowPageBody;
  savedPage?: FlowPageBody;
  isDirty: boolean;
  referencePages?: FlowPageBody[];
  disabled?: boolean;
  onChange: (page: FlowPageBody) => boolean;
  onExpandObjective?: (nodeId: string) => void;
  onReorderObjective?: (nodeId: string, position: number) => void | Promise<void>;
  nodeIndex?: FlowBookNodeIndexEntry[];
  onOpenNode?: (pageId: string, nodeId: string) => void;
  focusNodeId?: string;
  focusRequest?: number;
  tourZoom?: boolean;
}

export function canvasNodeSpec(node: FlowPageNode) {
  return flowPageNodeSpecFor(node) ?? flowNodeSpecForEditor(node.nodeType, String(node.config.label ?? ""));
}
