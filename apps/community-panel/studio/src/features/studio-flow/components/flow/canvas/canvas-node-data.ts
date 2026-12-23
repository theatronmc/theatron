import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  scopedFlowNodeConfigIssues,
  type ExtensionEntryNodeConfig,
  type FlowPageEdge,
  type FlowPageExtensionCatalogItem,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { matchesEntryPin } from "@/features/studio-flow/components/flow/flow-extension-editing";
import type { PageCanvasNode } from "@/features/studio-flow/components/flow/canvas/canvas-model";

type NodeData = PageCanvasNode["data"];
export type NodeDecorator = (node: PageCanvasNode, extra: Omit<Partial<NodeData>, "node">) => PageCanvasNode;

function sameFields(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  return Object.keys(right).every((key) => Object.is(left[key], right[key]));
}

export function createStableNodeDecorator(): NodeDecorator {
  const datas = new WeakMap<NodeData, NodeData>();
  const nodes = new WeakMap<PageCanvasNode, PageCanvasNode>();
  return (node, extra) => {
    const next = { ...node.data, ...extra };
    const cached = datas.get(node.data);
    const data = cached && sameFields(cached, next) ? cached : next;
    datas.set(node.data, data);
    const decorated = nodes.get(node);
    if (decorated?.data === data) return decorated;
    const result = { ...node, data };
    nodes.set(node, result);
    return result;
  };
}

export function keepUnchangedNodeData(previous: PageCanvasNode | undefined, next: PageCanvasNode): PageCanvasNode {
  const unchanged = previous && JSON.stringify(previous.data.node) === JSON.stringify(next.data.node);
  return unchanged ? { ...next, data: previous.data } : next;
}

export function actionNeedsSetup(node: FlowPageNode): boolean {
  return scopedFlowNodeConfigIssues(node).some(({ path }) => {
    const value = node.config[path];
    return value === undefined || value === null || (typeof value === "string" && !value.trim());
  });
}

const entryKey = (entry: Pick<ExtensionEntryNodeConfig, "extensionId" | "entryId">) =>
  `${entry.extensionId}/${entry.entryId}`;

function extensionNodeStatus(
  nodeId: string,
  pinned: ExtensionEntryNodeConfig,
  entry: FlowPageExtensionCatalogItem | undefined,
  wiredInputs: ReadonlySet<string>,
) {
  const unavailable = !entry || !matchesEntryPin(pinned, entry);
  const root = entry?.configuration.nodes.find((schema) => schema.id === entry.configuration.root);
  const incomplete =
    !unavailable &&
    root?.kind === "object" &&
    root.fields.some(
      (field) =>
        field.required &&
        !Object.hasOwn(pinned.configuration, field.key) &&
        !pinned.ports.some(
          (port) =>
            port.literalField === field.key && (pinned.inputs?.[port.id] || wiredInputs.has(`${nodeId}/${port.id}`)),
        ),
    );
  return { unavailable, incomplete, summary: entry?.description };
}

export function nodesWithExtensionStatus(
  nodes: PageCanvasNode[],
  edges: FlowPageEdge[],
  catalog: readonly FlowPageExtensionCatalogItem[] | undefined,
  decorate: NodeDecorator,
): PageCanvasNode[] {
  if (!catalog) return nodes;
  const entries = new Map(catalog.map((item) => [entryKey(item), item]));
  const wiredInputs = new Set(edges.map((edge) => `${edge.target}/${edge.targetPort}`));
  return nodes.map((node) => {
    const { nodeType, config } = node.data.node;
    const pinned = nodeType === EXTENSION_ENTRY_NODE_TYPE ? extensionEntryNodeConfig(config) : undefined;
    return pinned
      ? decorate(node, extensionNodeStatus(node.id, pinned, entries.get(entryKey(pinned)), wiredInputs))
      : node;
  });
}
