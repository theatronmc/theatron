import type { FlowPageBody, FlowPageNode, FlowPageGraphIssue, FlowPortSpec } from "../flow";
import { FLOW_BOOK_CANVAS_LIMITS, canConnectFlowPorts, flowEdgeWaitIssue, flowEdgeWaitSeconds } from "./graph-contract";

/** Structural graph rules are independent of page contents and domain compilation. */
export interface TypedPageVocabulary {
  node(
    type: string,
  ): { configIssues(config: Record<string, unknown>): readonly { path: string; message: string }[] } | undefined;
  port(type: string, id: string, direction: FlowPortSpec["direction"], node: FlowPageNode): FlowPortSpec | undefined;
  validateReferences?(
    page: FlowPageBody,
    nodes: Map<string, FlowPageNode>,
    outgoing: Map<string, Array<{ target: string; index: number }>>,
    issues: FlowPageGraphIssue[],
  ): void;
}

type Outgoing = Map<string, Array<{ target: string; index: number }>>;

function indexNodes(page: FlowPageBody, vocabulary: TypedPageVocabulary, nodes: Map<string, FlowPageNode>) {
  const issues: FlowPageGraphIssue[] = [];
  const nodeIds = new Set<string>();
  for (const [index, node] of page.nodes.entries()) {
    if (nodeIds.has(node.id)) {
      issues.push({
        code: "node-id-duplicate",
        path: `nodes.${index}.id`,
        message: "The node identity must be unique in the Flow Page.",
      });
    }
    nodeIds.add(node.id);
    nodes.set(node.id, node);
    if (!boundedCanvasCoordinate(node.x) || !boundedCanvasCoordinate(node.y)) {
      issues.push({
        code: "node-position-out-of-bounds",
        path: `nodes.${index}`,
        message: "The node position is outside the canvas limits.",
      });
    }
    const spec = vocabulary.node(node.nodeType);
    if (!spec) {
      issues.push({
        code: "node-type-unknown",
        path: `nodes.${index}.nodeType`,
        message: "The node type does not belong to the Flow Page registry.",
      });
    } else {
      for (const invalid of spec.configIssues(node.config)) {
        const configPathSuffix = invalid.path ? `.${invalid.path}` : "";
        issues.push({
          code: "node-config-invalid",
          path: `nodes.${index}.config${configPathSuffix}`,
          message: invalid.message,
        });
      }
    }
  }
  return issues;
}

interface EdgeIndex {
  portUse: Map<string, number>;
  outgoing: Outgoing;
  incoming: Map<string, number>;
}

function indexEdges(
  page: FlowPageBody,
  vocabulary: TypedPageVocabulary,
  nodes: ReadonlyMap<string, FlowPageNode>,
  { portUse, outgoing, incoming }: EdgeIndex,
) {
  const issues: FlowPageGraphIssue[] = [];
  const edgeIds = new Set<string>();
  for (const [index, edge] of page.edges.entries()) {
    if (edgeIds.has(edge.id)) {
      issues.push({
        code: "edge-id-duplicate",
        path: `edges.${index}.id`,
        message: "The connection identity must be unique in the Flow Page.",
      });
    }
    edgeIds.add(edge.id);
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) {
      issues.push({
        code: "edge-endpoint-missing",
        path: `edges.${index}`,
        message: "The connection must stay between nodes of the same Flow Page.",
      });
      continue;
    }
    const sourceSpec = vocabulary.node(source.nodeType);
    const targetSpec = vocabulary.node(target.nodeType);
    const sourcePort = vocabulary.port(source.nodeType, edge.sourcePort, "output", source);
    const targetPort = vocabulary.port(target.nodeType, edge.targetPort, "input", target);
    if (!sourceSpec || !targetSpec || !canConnectFlowPorts(sourcePort, targetPort)) {
      issues.push({
        code: "edge-ports-incompatible",
        path: `edges.${index}`,
        message: "The connection uses incompatible ports.",
      });
      continue;
    }
    const waitIssue = flowEdgeWaitIssue(edge);
    if (
      waitIssue ||
      (flowEdgeWaitSeconds(edge) > 0 && (sourcePort?.kind !== "execution" || targetPort?.kind !== "execution"))
    ) {
      issues.push({
        code: "edge-wait-invalid",
        path: `edges.${index}.waitSeconds`,
        message: waitIssue ?? "Only an execution connection can wait.",
      });
    }
    incrementPortUse(portUse, source.id, sourcePort!);
    incrementPortUse(portUse, target.id, targetPort!);
    outgoing.set(source.id, [...(outgoing.get(source.id) ?? []), { target: target.id, index }]);
    incoming.set(target.id, incoming.get(target.id)! + 1);
  }
  return issues;
}

function depthOrder(outgoing: Outgoing, incoming: Map<string, number>, issues: FlowPageGraphIssue[]): string[] {
  // Authoring structure only: typed edges are directed; references are not edges.
  const queue = [...incoming.keys()].filter((id) => incoming.get(id) === 0);
  const depths = new Map(queue.map((id) => [id, 1]));
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue.at(cursor);
    if (id === undefined) continue;
    for (const edge of outgoing.get(id) ?? []) {
      const depth = depths.get(id)! + 1;
      if (depth > FLOW_BOOK_CANVAS_LIMITS.graphDepth) {
        issues.push({
          code: "graph-depth-exceeded",
          path: `edges.${edge.index}`,
          message: `A Flow Page path can hold at most ${FLOW_BOOK_CANVAS_LIMITS.graphDepth} nodes.`,
        });
      }
      depths.set(edge.target, Math.max(depth, depths.get(edge.target) ?? 1));
      incoming.set(edge.target, incoming.get(edge.target)! - 1);
      if (incoming.get(edge.target) === 0) queue.push(edge.target);
    }
  }
  return queue;
}

function cycleIssues(nodeIds: Iterable<string>, outgoing: Outgoing, issues: FlowPageGraphIssue[]) {
  // Edges must form a DAG, including self-loops and disconnected components.
  // Recursion is bounded by the node-count check in the caller, never by runtime data.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visiting.add(id);
    for (const edge of outgoing.get(id) ?? []) {
      if (visiting.has(edge.target)) {
        issues.push({
          code: "graph-cycle-detected",
          path: `edges.${edge.index}`,
          message: "Flow Page connections cannot form cycles.",
        });
      } else visit(edge.target);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of nodeIds) visit(id);
}

function viewportOutOfBounds(page: FlowPageBody): boolean {
  return (
    !boundedCanvasCoordinate(page.viewport.x) ||
    !boundedCanvasCoordinate(page.viewport.y) ||
    !Number.isFinite(page.viewport.zoom) ||
    page.viewport.zoom < FLOW_BOOK_CANVAS_LIMITS.minZoom ||
    page.viewport.zoom > FLOW_BOOK_CANVAS_LIMITS.maxZoom
  );
}

export function validateTypedPageGraph(
  page: FlowPageBody,
  vocabulary: TypedPageVocabulary,
  limits: { nodes: number; edges: number } = FLOW_BOOK_CANVAS_LIMITS,
): FlowPageGraphIssue[] {
  if (page.nodes.length > limits.nodes || page.edges.length > limits.edges) {
    return [
      { code: "graph-limit-exceeded", path: "nodes", message: "The Flow Page exceeds the shared canvas limits." },
    ];
  }
  const nodes = new Map<string, FlowPageNode>();
  const issues = indexNodes(page, vocabulary, nodes);
  const edgeIndex: EdgeIndex = {
    portUse: new Map(),
    outgoing: new Map(),
    incoming: new Map(page.nodes.map((node) => [node.id, 0])),
  };
  issues.push(...indexEdges(page, vocabulary, nodes, edgeIndex));
  const { portUse, outgoing, incoming } = edgeIndex;
  vocabulary.validateReferences?.(page, nodes, outgoing, issues);
  const queue = depthOrder(outgoing, incoming, issues);
  if (queue.length !== nodes.size) cycleIssues(nodes.keys(), outgoing, issues);
  for (const [key, count] of portUse) {
    if (count > 1) {
      issues.push({ code: "port-multiplicity-exceeded", path: key, message: "This port accepts a single connection." });
    }
  }
  if (viewportOutOfBounds(page)) {
    issues.push({
      code: "viewport-out-of-bounds",
      path: "viewport",
      message: "The viewport is outside the canvas limits.",
    });
  }
  return issues;
}

function boundedCanvasCoordinate(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= FLOW_BOOK_CANVAS_LIMITS.coordinate;
}

function incrementPortUse(counts: Map<string, number>, nodeId: string, port: FlowPortSpec): void {
  if (port.multiple) return;
  const key = `nodes.${nodeId}.ports.${port.id}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
