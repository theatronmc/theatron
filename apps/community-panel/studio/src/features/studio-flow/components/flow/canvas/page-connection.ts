import type { Connection, Edge } from "@xyflow/react";
import {
  FLOW_BOOK_CANVAS_LIMITS,
  canConnectFlowPorts,
  checkConnection,
  compositionPagePort,
  introducedPageIssues,
  repeatedNewConditions,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
  type FlowPortSpec,
} from "@apeyron-engineering/shared-types";
import { flowCanvasTargetHandle, flowCanvasTargetPort } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { releaseWiredInput } from "@/features/studio-flow/components/flow/flow-extension-editing";
import { canvasNodeSpec } from "@/features/studio-flow/components/flow/canvas/canvas-model";

export type ConnectionRequest = Pick<Connection | Edge, "source" | "target" | "sourceHandle" | "targetHandle">;

export interface ConnectionStart {
  nodeId: string;
  handleId: string | null;
  handleType: "source" | "target";
}

export function handleKey(
  nodeId: string,
  handleType: "source" | "target",
  handleId: string | null | undefined,
): string {
  return `${nodeId}\0${handleType}\0${handleId ?? ""}`;
}

function proposedEdge(page: FlowPageBody, connection: ConnectionRequest): FlowPageEdge {
  return {
    id: crypto.randomUUID(),
    source: connection.source,
    sourcePort: connection.sourceHandle ?? "",
    target: connection.target,
    targetPort: flowCanvasTargetPort(
      page,
      connection.source,
      connection.sourceHandle ?? "",
      connection.target,
      connection.targetHandle ?? "",
    ),
  };
}

function withEdge(page: FlowPageBody, edge: FlowPageEdge): FlowPageBody {
  return { ...releaseWiredInput(page, edge.target, edge.targetPort), edges: [...page.edges, edge] };
}

function resolvedPort(
  node: FlowPageNode | undefined,
  portId: string,
  direction: FlowPortSpec["direction"],
): FlowPortSpec | undefined {
  return node && compositionPagePort(node.nodeType, portId, direction, node);
}

function portInUse(
  page: FlowPageBody,
  nodes: ReadonlyMap<string, FlowPageNode>,
  nodeId: string,
  port: FlowPortSpec,
): boolean {
  return page.edges.some((edge) => {
    const [own, ownPort, direction] =
      port.direction === "output"
        ? ([edge.source, edge.sourcePort, "output"] as const)
        : ([edge.target, edge.targetPort, "input"] as const);
    return own === nodeId && resolvedPort(nodes.get(own), ownPort, direction)?.id === port.id;
  });
}

function closesLoop(page: FlowPageBody, edge: FlowPageEdge): boolean {
  const reached = new Set([edge.target]);
  for (const id of reached) for (const next of page.edges) if (next.source === id) reached.add(next.target);
  return reached.has(edge.source);
}

function readsAnotherCondition(page: FlowPageBody, edge: FlowPageEdge): boolean {
  return repeatedNewConditions(page, { nodes: page.nodes, edges: [...page.edges, edge] }).length > 0;
}

function portsAllow(page: FlowPageBody, edge: FlowPageEdge): boolean {
  if (page.edges.length >= FLOW_BOOK_CANVAS_LIMITS.edges) return false;
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const source = resolvedPort(nodes.get(edge.source), edge.sourcePort, "output");
  const target = resolvedPort(nodes.get(edge.target), edge.targetPort, "input");
  if (!source || !target || !canConnectFlowPorts(source, target)) return false;
  if (!source.multiple && portInUse(page, nodes, edge.source, source)) return false;
  if (!target.multiple && portInUse(page, nodes, edge.target, target)) return false;
  if (nodes.get(edge.target)?.nodeType === "condition.gate" && readsAnotherCondition(page, edge)) return false;
  return !closesLoop(page, edge);
}

type PageConnector = (connection: ConnectionRequest) => FlowPageBody | null;

function pageConnector(page: FlowPageBody): PageConnector {
  const introduced = introducedPageIssues(page);
  return (connection) => {
    const edge = proposedEdge(page, connection);
    if (!portsAllow(page, edge) || !checkConnection(page, edge).compatible) return null;
    const next = withEdge(page, edge);
    return introduced(next).length ? null : next;
  };
}

export function connectedPage(page: FlowPageBody, connection: ConnectionRequest): FlowPageBody | null {
  return pageConnector(page)(connection);
}

interface Candidate {
  request: ConnectionRequest;
  key: string;
}

function candidates(page: FlowPageBody, from: ConnectionStart): Candidate[] {
  const start = { nodeId: from.nodeId, handleId: from.handleId };
  const fromSource = from.handleType === "source";
  const direction = fromSource ? "input" : "output";
  const handleType = fromSource ? "target" : "source";
  return page.nodes.flatMap((node) =>
    canvasNodeSpec(node)
      .ports.filter((port) => port.direction === direction)
      .map((port): Candidate => {
        const handleId = fromSource ? flowCanvasTargetHandle(node.nodeType, port.id) : port.id;
        const end = { nodeId: node.id, handleId };
        const [source, target] = fromSource ? [start, end] : [end, start];
        return {
          request: {
            source: source.nodeId,
            sourceHandle: source.handleId,
            target: target.nodeId,
            targetHandle: target.handleId,
          },
          key: handleKey(node.id, handleType, handleId),
        };
      }),
  );
}

export interface ConnectionInProgress {
  start: ConnectionStart;
  handles: ReadonlySet<string>;
}

export function handleCompatibility(
  connection: ConnectionInProgress | null | undefined,
  nodeId: string,
  handleType: "source" | "target",
  handleId: string,
): boolean | undefined {
  if (!connection) return undefined;
  const key = handleKey(nodeId, handleType, handleId);
  if (connection.handles.has(key)) return true;
  const { start } = connection;
  return key === handleKey(start.nodeId, start.handleType, start.handleId) ? undefined : false;
}

export function refusesConnection(
  connection: ConnectionInProgress | null | undefined,
  nodeId: string,
  compatibilities: readonly (boolean | undefined)[],
): boolean {
  return Boolean(connection) && connection?.start.nodeId !== nodeId && !compatibilities.includes(true);
}

export function compatibleHandles(page: FlowPageBody, from: ConnectionStart): ReadonlySet<string> {
  const connect = pageConnector(page);
  return new Set(
    candidates(page, from)
      .filter(({ request }) => connect(request))
      .map(({ key }) => key),
  );
}
