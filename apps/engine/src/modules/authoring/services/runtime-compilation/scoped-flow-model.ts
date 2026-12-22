import {
  resolveScopedFlowGate,
  CONTENT_KIND,
  type FlowScope,
  type FlowVocabulary,
  type PublishCaptureCandidate,
  type ScopedFlow,
  type ScopedFlowEdge,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";

export interface FlowSite {
  vocabulary: FlowVocabulary;
  label: string;
  path: string;
  nodeId(id: string): string | undefined;
  nodePath(id: string): string;
  edgePath(edgeId: string): string;
  details: Record<string, unknown>;
  namedDetails: Record<string, unknown>;
}

interface ScopedFlowOwner {
  scope: FlowScope;
  ownerKey: string;
  label: string;
  flow: ScopedFlow;
}

export function scopedFlowOwners(candidate: PublishCaptureCandidate): ScopedFlowOwner[] {
  const owners: ScopedFlowOwner[] = [];
  for (const placement of candidate.composition.placements) {
    const scope = placementFlowScope(placement);
    const flow = readScopedFlow(placement.body.flow);
    if (scope && flow)
      owners.push({
        scope,
        ownerKey: typeof placement.body.key === "string" ? placement.body.key : `direct:placement/${placement.key}`,
        label: placement.label,
        flow,
      });
  }
  return owners;
}

export function placementFlowSite(owner: ScopedFlowOwner): FlowSite {
  const path = `placements.${owner.scope}.${owner.ownerKey}.flow`;
  return {
    vocabulary: owner.scope,
    label: owner.label,
    path,
    nodeId: (id) => id,
    nodePath: (id) => `${path}.${id}`,
    edgePath: (edgeId) => `${path}.edges.${edgeId}`,
    details: { scope: owner.scope, ownerKey: owner.ownerKey },
    namedDetails: { scope: owner.scope, ownerKey: owner.ownerKey, ownerLabel: owner.label },
  };
}

export function placementFlowScope(
  placement: PublishCaptureCandidate["composition"]["placements"][number],
): FlowScope | null {
  if (placement.kind === CONTENT_KIND.REGION) return "region";
  if (placement.kind !== "world-point") return null;
  const markerKind = placement.body.kind;
  if (markerKind === "poi") return "point";
  if (markerKind === "spawn") return "spawn";
  return null;
}

export function readScopedFlow(value: unknown): ScopedFlow | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) return null;
  const nodes = candidate.nodes.filter(isScopedFlowNode);
  const edges = candidate.edges.filter(isScopedFlowEdge);
  return { schemaVersion: 1, nodes, edges };
}

function isScopedFlowNode(value: unknown): value is ScopedFlowNode {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && typeof record.nodeType === "string";
}

function isScopedFlowEdge(value: unknown): value is ScopedFlowEdge {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.source === "string" && typeof record.target === "string";
}

export function compileReachableScopedFlow(flow: ScopedFlow): {
  startNodeIds: string[];
  nodes: ScopedFlowNode[];
  edges: ScopedFlowEdge[];
} {
  const startNodeIds = flow.nodes
    .filter(isRuntimeStartNode)
    .map((node) => node.id)
    .sort((a, b) => a.localeCompare(b));
  const reachable = reachableNodeIds(startNodeIds, flow.edges);
  const nodesById = new Map(flow.nodes.map((node) => [node.id, node]));
  const sortedEdges = flow.edges
    .filter((edge) => reachable.has(edge.source) && reachable.has(edge.target))
    .sort(compareScopedFlowEdges);
  const outgoing = new Map<string, ScopedFlowEdge[]>();
  for (const edge of sortedEdges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  }
  const orderedNodeIds: string[] = [];
  const seen = new Set<string>();
  const queue = [...startNodeIds];
  for (let nodeId = queue.shift(); nodeId !== undefined; nodeId = queue.shift()) {
    if (seen.has(nodeId) || !nodesById.has(nodeId)) continue;
    seen.add(nodeId);
    orderedNodeIds.push(nodeId);
    for (const edge of outgoing.get(nodeId) ?? []) queue.push(edge.target);
  }
  return {
    startNodeIds,
    nodes: orderedNodeIds.flatMap((id) => {
      const node = nodesById.get(id);
      return node ? [resolveScopedFlowGate(flow, node)] : [];
    }),
    edges: sortedEdges,
  };
}

export function isRuntimeStartNode(node: ScopedFlowNode): boolean {
  return node.start === true && node.deletable === false;
}

export function reachableNodeIds(startNodeIds: string[], edges: ScopedFlowEdge[]): Set<string> {
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const reachable = new Set<string>();
  const queue = [...startNodeIds];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const target of outgoing.get(id) ?? []) queue.push(target);
  }
  return reachable;
}

function compareScopedFlowEdges(a: ScopedFlowEdge, b: ScopedFlowEdge): number {
  return (
    a.id.localeCompare(b.id) ||
    a.source.localeCompare(b.source) ||
    (a.sourcePort ?? "").localeCompare(b.sourcePort ?? "") ||
    a.target.localeCompare(b.target) ||
    (a.targetPort ?? "").localeCompare(b.targetPort ?? "")
  );
}

export function withoutScopedFlow(body: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...body };
  delete rest.flow;
  return rest;
}
