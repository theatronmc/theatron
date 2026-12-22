import {
  flowVocabularySpecs,
  type FlowVocabulary,
  type ScopedFlow,
  type ScopedFlowEdge,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";

const FORMAT = "theatron:scoped-flow-selection-v2";

export type ScopedFlowClipboardFailure = "otherServer" | "otherVocabulary" | "invalid";

export class ScopedFlowClipboardError extends Error {
  constructor(readonly reason: ScopedFlowClipboardFailure) {
    super(`Scoped Flow selection can't be pasted: ${reason}`);
    this.name = "ScopedFlowClipboardError";
  }
}

interface ClipboardOrigin {
  serverId: string;
  vocabulary: FlowVocabulary;
}

/** Exclude owner-bound starts and region behavior nodes from clipboard selections. */
export function copyableScopedNode(node: Pick<ScopedFlowNode, "nodeType" | "start" | "deletable">): boolean {
  return node.start !== true && node.deletable !== false && !node.nodeType.startsWith("module:");
}

export function copyScopedFlowSelection(
  flow: ScopedFlow,
  ids: ReadonlySet<string>,
  origin: ClipboardOrigin,
): string | null {
  const nodes = flow.nodes.filter((node) => ids.has(node.id) && copyableScopedNode(node));
  if (!nodes.length) return null;
  const kept = new Set(nodes.map((node) => node.id));
  const edges = flow.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target));
  return JSON.stringify({ format: FORMAT, ...origin, nodes, edges });
}

/** Return `null` for ordinary text and throw if the destination cannot accept a scoped selection. */
export function pasteScopedFlowSelection(
  text: string,
  target: ClipboardOrigin,
  position: { x: number; y: number },
): { nodes: ScopedFlowNode[]; edges: ScopedFlowEdge[] } | null {
  let clipboard: unknown;
  try {
    clipboard = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(clipboard) || clipboard.format !== FORMAT) return null;
  if (clipboard.serverId !== target.serverId) throw new ScopedFlowClipboardError("otherServer");
  if (clipboard.vocabulary !== target.vocabulary) throw new ScopedFlowClipboardError("otherVocabulary");
  const allowed = new Set(flowVocabularySpecs(target.vocabulary).map((spec) => spec.type));
  const { nodes, edges } = clipboard;
  if (
    !Array.isArray(nodes) ||
    !nodes.length ||
    !Array.isArray(edges) ||
    !nodes.every((node) => isCopiedNode(node, allowed))
  ) {
    throw new ScopedFlowClipboardError("invalid");
  }

  const ids = new Map(nodes.map((node) => [node.id, `node:${crypto.randomUUID()}`]));
  const originX = Math.min(...nodes.map((node) => node.x));
  const originY = Math.min(...nodes.map((node) => node.y));
  const pastedNodes = nodes.flatMap((original): ScopedFlowNode[] => {
    const id = ids.get(original.id);
    if (id === undefined) return [];
    const config = structuredClone(original.config);
    // A pasted action opens its own dialogue on first use.
    if (original.nodeType === "action.conversation") delete config.conversationId;
    return [
      {
        id,
        nodeType: original.nodeType,
        config,
        x: original.x + position.x - originX,
        y: original.y + position.y - originY,
      },
    ];
  });
  const pastedEdges = edges.flatMap((edge): ScopedFlowEdge[] => {
    if (!isCopiedEdge(edge)) return [];
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (source === undefined || target === undefined) return [];
    return [
      {
        id: `edge:${crypto.randomUUID()}`,
        source,
        target,
        ...(typeof edge.sourcePort === "string" ? { sourcePort: edge.sourcePort } : {}),
        ...(typeof edge.targetPort === "string" ? { targetPort: edge.targetPort } : {}),
        ...(typeof edge.waitSeconds === "number" ? { waitSeconds: edge.waitSeconds } : {}),
      },
    ];
  });
  return { nodes: pastedNodes, edges: pastedEdges };
}

function isCopiedNode(value: unknown, allowed: ReadonlySet<string>): value is ScopedFlowNode {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.nodeType === "string" &&
    allowed.has(value.nodeType) &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    isRecord(value.config) &&
    copyableScopedNode(value as unknown as ScopedFlowNode)
  );
}

function isCopiedEdge(value: unknown): value is ScopedFlowEdge {
  return isRecord(value) && typeof value.source === "string" && typeof value.target === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
