import {
  EXTENSION_ENTRY_NODE_TYPE,
  allocatedNodeConfig,
  compositionGraphIssues,
  configPathValue,
  filterCompatibleEdges,
  identityFieldPaths,
  introducedPageIssues,
  nodeFamily,
  pageTrigger,
  remapFlowNodes,
  remapNodeConfigReferences,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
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

function withOwnIdentities(originals: readonly FlowPageNode[], copies: readonly FlowPageNode[]): FlowPageNode[] {
  const renamed = new Map<string, string>();
  const owned = copies.map((node, index) => {
    const family = nodeFamily(node.nodeType);
    if (!family?.identities.length) return node;
    const config = family.defaultConfig ? node.config : allocatedNodeConfig(node.nodeType, node.id, node.config);
    for (const identity of family.identities)
      for (const path of identityFieldPaths(identity)) {
        const before = configPathValue(originals[index]?.config ?? {}, path);
        const after = configPathValue(config, path);
        if (typeof before === "string" && typeof after === "string")
          renamed.set(`${identity.resourceKind}\0${before}`, after);
      }
    return { ...node, config };
  });
  return owned.map((node) => ({
    ...node,
    config: remapNodeConfigReferences(node.nodeType, node.config, (value, reference) =>
      reference.kind === "resource" ? (renamed.get(`${reference.resourceKind}\0${value}`) ?? value) : value,
    ),
  }));
}

function subjectEdges(
  page: FlowPageBody,
  nodes: readonly FlowPageNode[],
  edges: readonly FlowPageEdge[],
): FlowPageEdge[] {
  return nodes.flatMap((node): FlowPageEdge[] => {
    const subject = pageTrigger(node.nodeType)?.subject;
    if (!subject || edges.some((edge) => edge.target === node.id && edge.targetPort === subject.input.id)) return [];
    const [owner, ...others] = page.nodes.filter((entry) => subject.families.includes(entry.nodeType));
    if (!owner || others.length) return [];
    const port = subject.input.id;
    return [{ id: crypto.randomUUID(), source: owner.id, sourcePort: port, target: node.id, targetPort: port }];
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
  if (compositionGraphIssues(source).length)
    throw new FlowClipboardError("invalidSelection", "The copied selection is not valid.");
  if (
    clipboard.compositionId !== compositionId &&
    source.nodes.some((node) => node.nodeType !== EXTENSION_ENTRY_NODE_TYPE)
  )
    throw new FlowClipboardError("otherServer", "Paste the nodes into the server they came from.");
  const [copy] = remapFlowNodes([source], () => crypto.randomUUID());
  if (!copy) throw new FlowClipboardError("invalidSelection", "The copied selection is not valid.");
  const origin = {
    x: Math.min(...source.nodes.map((node) => node.x)),
    y: Math.min(...source.nodes.map((node) => node.y)),
  };
  const nodes = withOwnIdentities(source.nodes, copy.nodes).map((node) => ({
    ...node,
    x: node.x + position.x - origin.x,
    y: node.y + position.y - origin.y,
  }));
  const pasted = [...subjectEdges(page, nodes, copy.edges), ...copy.edges];
  const kept = filterCompatibleEdges({ nodes: [...page.nodes, ...nodes], edges: page.edges }, pasted);
  const next = { ...page, nodes: [...page.nodes, ...nodes], edges: [...page.edges, ...kept] };
  const [issue] = introducedPageIssues(page)(next);
  if (issue) throw new FlowClipboardError("graph", issue.message);
  return next;
}

export function editingFlowText(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("input, textarea, select, [contenteditable], [role='textbox']");
}
