import {
  EXTENSION_ENTRY_NODE_TYPE,
  flowPageNodeSpecFor,
  remapFlowNodes,
  validateFlowPageGraph,
  type FlowPageBody,
} from "@apeyron-engineering/shared-types";

const FORMAT = "theatron:flow-selection-v1";

export class FlowClipboardError extends Error {
  constructor(
    readonly reason: "otherServer" | "invalidSelection" | "graph",
    message: string,
  ) {
    super(message);
    this.name = "FlowClipboardError";
  }
}

export function copyFlowSelection(page: FlowPageBody, ids: Set<string>, compositionId: string): string {
  return JSON.stringify({
    format: FORMAT,
    compositionId,
    page: {
      ...page,
      nodes: page.nodes.filter((node) => ids.has(node.id)),
      edges: page.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    },
  });
}

export function pasteFlowSelection(
  text: string,
  page: FlowPageBody,
  compositionId: string,
  position: { x: number; y: number },
): FlowPageBody | null {
  let clipboard;
  try {
    clipboard = JSON.parse(text);
  } catch {
    return null;
  }
  if (clipboard?.format !== FORMAT) return null;
  const source: FlowPageBody = clipboard.page;
  if (!source || !Array.isArray(source.nodes) || !source.nodes.length || !Array.isArray(source.edges))
    throw new FlowClipboardError("invalidSelection", "The copied selection is not valid.");
  // Validate before trusting clipboard fields; all normal save/Quest checks still run in onChange.
  if (validateFlowPageGraph(source).length || source.nodes.some((node) => !flowPageNodeSpecFor(node)))
    throw new FlowClipboardError("invalidSelection", "The copied selection is not valid.");
  if (
    clipboard.compositionId !== compositionId &&
    source.nodes.some((node) => node.nodeType !== EXTENSION_ENTRY_NODE_TYPE)
  )
    throw new FlowClipboardError("otherServer", "Paste the nodes into the server they came from.");
  // Fresh identities by the same remap a chapter install uses (Sprint 153), anchored at the cursor.
  const [copy] = remapFlowNodes([source], () => crypto.randomUUID());
  if (!copy) throw new FlowClipboardError("invalidSelection", "The copied selection is not valid.");
  const origin = {
    x: Math.min(...source.nodes.map((node) => node.x)),
    y: Math.min(...source.nodes.map((node) => node.y)),
  };
  const nodes = copy.nodes.map((node) => ({
    ...node,
    x: node.x + position.x - origin.x,
    y: node.y + position.y - origin.y,
  }));
  const next = { ...page, nodes: [...page.nodes, ...nodes], edges: [...page.edges, ...copy.edges] };
  const issue = validateFlowPageGraph(next)[0];
  if (issue) throw new FlowClipboardError("graph", issue.message);
  return next;
}

export function editingFlowText(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("input, textarea, select, [contenteditable], [role='textbox']");
}
