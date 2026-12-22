import {
  sameExtensionType,
  type ExtensionEntry,
  type ExtensionGraph,
  type ExtensionDiagnostic,
} from "@apeyron-engineering/shared-types/extensions";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";
import { present } from "engine/shared/present.ts";

export type GraphNode = ExtensionGraph["nodes"][number];
export type GraphEdge = ExtensionGraph["edges"][number];
export type GraphModel = {
  nodes: Map<string, GraphNode>;
  entries: Map<string, ExtensionEntry>;
  execution: GraphEdge[];
  data: GraphEdge[];
  order: string[];
};
export type GraphFailure = (path: string, message: string) => void;
export const evaluates = (entry: ExtensionEntry) => entry.family === "condition" || entry.family === "value";

export const nodeOf = (nodes: Map<string, GraphNode>, id: string): GraphNode => present(nodes.get(id), `node ${id}`);
export const entryOf = (entries: Map<string, ExtensionEntry>, entryId: string): ExtensionEntry =>
  present(entries.get(entryId), `entry ${entryId}`);
export const portOf = (entry: ExtensionEntry, portId: string) =>
  present(
    entry.ports.find((port) => port.id === portId),
    `port ${portId} of entry ${entry.id}`,
  );

export function topological(ids: string[], edges: GraphEdge[]): string[] {
  const remaining = new Map(ids.map((id) => [id, 0]));
  for (const edge of edges) {
    const count = remaining.get(edge.to.node);
    if (count !== undefined) remaining.set(edge.to.node, count + 1);
  }
  const ready = ids.filter((id) => remaining.get(id) === 0).sort(compareCodeUnits),
    order: string[] = [];
  for (let id = ready.shift(); id !== undefined; id = ready.shift()) {
    order.push(id);
    for (const edge of edges.filter((edge) => edge.from.node === id)) {
      const previous = remaining.get(edge.to.node);
      if (previous === undefined) continue;
      const count = previous - 1;
      remaining.set(edge.to.node, count);
      if (count === 0) {
        ready.push(edge.to.node);
        ready.sort(compareCodeUnits);
      }
    }
  }
  return order;
}

export function graphTopology(
  graph: ExtensionGraph,
  entries: Map<string, ExtensionEntry>,
  diagnostics: ExtensionDiagnostic[],
  fail: GraphFailure,
): GraphModel | undefined {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (nodes.size !== graph.nodes.length) fail("nodes", "Duplicate graph node identifier");
  const execution: GraphEdge[] = [],
    data: GraphEdge[] = [],
    identities = new Set<string>(),
    inputs = new Set<string>();
  for (const [i, edge] of graph.edges.entries()) {
    const path = `edges[${i}]`;
    const source = nodes.get(edge.from.node),
      target = nodes.get(edge.to.node);
    if (!source || !target) {
      fail(path, "Edge refers to an unknown node");
      continue;
    }
    const from = entryOf(entries, source.entryId).ports.find((port) => port.id === edge.from.port);
    const to = entryOf(entries, target.entryId).ports.find((port) => port.id === edge.to.port);
    if (!from || !to || from.direction !== "output" || to.direction !== "input" || from.channel !== to.channel) {
      fail(path, "Edge endpoints require matching channels and output-to-input direction");
      continue;
    }
    const identity = `${edge.from.node}.${edge.from.port}>${edge.to.node}.${edge.to.port}`;
    if (identities.has(identity)) fail(path, "Duplicate edge");
    identities.add(identity);
    if (from.channel === "execution") execution.push(edge);
    else {
      if (!from.type || !to.type || !sameExtensionType(from.type, to.type)) fail(path, "Data edge types differ");
      const input = `${edge.to.node}.${edge.to.port}`;
      if (inputs.has(input)) fail(path, "Data inputs accept one source");
      inputs.add(input);
      data.push(edge);
    }
  }
  if (diagnostics.length) return;
  const executable = [...nodes.values()]
    .filter((node) => !evaluates(entryOf(entries, node.entryId)))
    .map((node) => node.id);
  const order = topological(executable, execution);
  if (order.length !== executable.length)
    fail("edges", "Execution cycles require a future bounded repetition primitive");
  if (topological([...nodes.keys()], data).length !== nodes.size) fail("edges", "Data dependency cycle");
  if (!graph.nodes.some((node) => entryOf(entries, node.entryId).family === "event"))
    fail("nodes", "Graph requires an event");
  for (const id of executable)
    if (
      entryOf(entries, nodeOf(nodes, id).entryId).family !== "event" &&
      !execution.some((edge) => edge.to.node === id)
    )
      fail(`nodes.${id}`, "Executable node is not reachable from an event");
  return diagnostics.length ? undefined : { nodes, entries, execution, data, order };
}
