import { flowPageNodeSpecFor, type FlowPageNode, type FlowPortKind } from "../flow";
import { EXTENSION_ENTRY_NODE_TYPE } from "../flow-extension-node";
import { vocabularyReads, vocabularyRuns, vocabularyStarts, type VocabularyRoot } from "../flow-vocabulary";
import { compositionPagePort } from "./page-graph";
import {
  NPC_PAGE_TRIGGERS,
  POINT_PAGE_TRIGGERS,
  REGION_PAGE_TRIGGERS,
  SPAWN_PAGE_TRIGGERS,
  type PageTrigger,
} from "./page-triggers";

export interface ProposedConnection {
  source: string;
  sourcePort?: string;
  target: string;
  targetPort?: string;
}

export interface CompatibilityPage<E extends ProposedConnection> {
  nodes: readonly FlowPageNode[];
  edges: readonly E[];
}

/** The first node that cannot run, nearest to the connection, and the Root that refuses it. */
export interface Incompatibility {
  nodeId: string;
  nodeType: string;
  rootId: string;
  rootKind: VocabularyRoot;
}

export type ConnectionCheck = { compatible: true } | { compatible: false; reason: Incompatibility };

interface Root {
  id: string;
  kind: VocabularyRoot;
}

const COMPATIBLE: ConnectionCheck = { compatible: true };

const PAGE_TRIGGER_KINDS: ReadonlyMap<string, VocabularyRoot> = new Map(
  (
    [
      ["npc-trigger", NPC_PAGE_TRIGGERS],
      ["region-trigger", REGION_PAGE_TRIGGERS],
      ["point-trigger", POINT_PAGE_TRIGGERS],
      ["spawn-trigger", SPAWN_PAGE_TRIGGERS],
    ] as const satisfies ReadonlyArray<readonly [VocabularyRoot, readonly PageTrigger[]]>
  ).flatMap(([kind, triggers]) => triggers.map((trigger): [string, VocabularyRoot] => [trigger.spec.type, kind])),
);

const GRAPH_ROOT_KINDS = ["global-event", "quest-completion"] as const satisfies readonly VocabularyRoot[];

/**
 * The Root kind a node starts, or undefined for a node that starts nothing. A Region, Point or Spawn trigger
 * is told from the global event of the same Vocabulary type by its own node type, which only a page trigger has.
 */
function rootKindOf(node: FlowPageNode): VocabularyRoot | undefined {
  const trigger = PAGE_TRIGGER_KINDS.get(node.nodeType);
  if (trigger) return trigger;
  if (node.nodeType === EXTENSION_ENTRY_NODE_TYPE && flowPageNodeSpecFor(node)?.category !== "event") return undefined;
  return GRAPH_ROOT_KINDS.find((kind) => vocabularyStarts(kind, node.nodeType));
}

function appendTo(index: Map<string, ProposedConnection[]>, nodeId: string, edge: ProposedConnection): void {
  const edges = index.get(nodeId);
  if (edges) edges.push(edge);
  else index.set(nodeId, [edge]);
}

type Direction = "forward" | "backward";
type EdgeKind = "execution" | "condition" | "other";

function isGate(node: FlowPageNode): boolean {
  return node.nodeType === "condition.gate";
}

class PageGraph {
  readonly nodes = new Map<string, FlowPageNode>();
  private readonly into = new Map<string, ProposedConnection[]>();
  private readonly out = new Map<string, ProposedConnection[]>();
  private readonly kinds = new WeakMap<ProposedConnection, EdgeKind>();

  constructor(nodes: readonly FlowPageNode[], edges: readonly ProposedConnection[]) {
    for (const node of nodes) this.nodes.set(node.id, node);
    for (const edge of edges) {
      appendTo(this.into, edge.target, edge);
      appendTo(this.out, edge.source, edge);
    }
  }

  portKind(nodeId: string, portId: string | undefined, direction: "input" | "output"): FlowPortKind | undefined {
    const node = this.nodes.get(nodeId);
    return node && compositionPagePort(node.nodeType, portId, direction, node)?.kind;
  }

  kindOf(edge: ProposedConnection): EdgeKind {
    const known = this.kinds.get(edge);
    if (known) return known;
    const kind = this.classify(edge);
    this.kinds.set(edge, kind);
    return kind;
  }

  private classify(edge: ProposedConnection): EdgeKind {
    const input = this.portKind(edge.target, edge.targetPort, "input");
    if (input === "condition") return "condition";
    if (input !== "execution") return "other";
    const output = this.portKind(edge.source, edge.sourcePort, "output");
    return output === "execution" || output === "condition" ? output : "other";
  }

  private reach(start: FlowPageNode, direction: Direction, kind: Exclude<EdgeKind, "other">): FlowPageNode[] {
    const reached = new Map<string, FlowPageNode>([[start.id, start]]);
    const edges = direction === "forward" ? this.out : this.into;
    for (const node of reached.values()) {
      if (kind === "condition" && node.nodeType === EXTENSION_ENTRY_NODE_TYPE) continue;
      for (const edge of edges.get(node.id) ?? []) {
        const next = this.nodes.get(direction === "forward" ? edge.target : edge.source);
        if (next && this.kindOf(edge) === kind && !reached.has(next.id)) reached.set(next.id, next);
      }
    }
    return [...reached.values()];
  }

  /** The nodes that run once `start` runs, `start` first and nearest first. */
  runsAfter(start: FlowPageNode): FlowPageNode[] {
    return this.reach(start, "forward", "execution");
  }

  /** The Roots a chain through `start` runs under, nearest first. */
  rootsOf(start: FlowPageNode): Root[] {
    return this.reach(start, "backward", "execution").flatMap((node) => {
      const kind = rootKindOf(node);
      return kind ? [{ id: node.id, kind }] : [];
    });
  }

  /** The nodes whose result flows into `start` as a condition, `start` first. An extension computes its own result. */
  conditionsOf(start: FlowPageNode): FlowPageNode[] {
    return this.reach(start, "backward", "condition");
  }

  /** The Quests that read `start`'s result as a condition, or read `start` itself when it is one. */
  questsReading(start: FlowPageNode): FlowPageNode[] {
    return this.reach(start, "forward", "condition").filter((node) => node.nodeType === "quest");
  }

  /** The conditions that reach `gate` through All, Any, Not or an Objective, even when they also reach it directly. */
  groupedConditionsOf(gate: FlowPageNode): Set<FlowPageNode> {
    const grouped = new Set<FlowPageNode>();
    for (const edge of this.into.get(gate.id) ?? []) {
      const source = this.nodes.get(edge.source);
      if (!source || this.kindOf(edge) !== "condition") continue;
      for (const condition of this.conditionsOf(source)) if (condition !== source) grouped.add(condition);
    }
    return grouped;
  }

  feedsGate(edge: ProposedConnection): boolean {
    const target = this.nodes.get(edge.target);
    return target !== undefined && isGate(target) && this.kindOf(edge) === "condition";
  }

  /** The If / Else nodes that read `start`'s result, or read `start` itself when it is one. */
  gatesReading(start: FlowPageNode): FlowPageNode[] {
    return this.reach(start, "forward", "condition").filter(isGate);
  }

  inputKind(connection: ProposedConnection): FlowPortKind | undefined {
    return this.portKind(connection.target, connection.targetPort, "input");
  }
}

function firstRefusal(
  roots: readonly Root[],
  nodes: readonly FlowPageNode[],
  allows: (root: VocabularyRoot, node: FlowPageNode) => boolean,
): Incompatibility | undefined {
  for (const node of nodes)
    for (const root of roots)
      if (!allows(root.kind, node))
        return { nodeId: node.id, nodeType: node.nodeType, rootId: root.id, rootKind: root.kind };
  return undefined;
}

const runs = (root: VocabularyRoot, node: FlowPageNode) => vocabularyRuns(root, node.nodeType);

function gateRefusal(
  roots: readonly Root[],
  conditions: readonly FlowPageNode[],
  isDirect: (condition: FlowPageNode) => boolean,
): Incompatibility | undefined {
  return firstRefusal(roots, conditions, (root, node) => vocabularyReads(root, node.nodeType, isDirect(node)));
}

function firstOf<T, R>(entries: readonly T[], find: (entry: T) => R | undefined): R | undefined {
  for (const entry of entries) {
    const found = find(entry);
    if (found) return found;
  }
  return undefined;
}

function incompatibilityOf(graph: PageGraph, connection: ProposedConnection): Incompatibility | undefined {
  const source = graph.nodes.get(connection.source);
  const target = graph.nodes.get(connection.target);
  if (!source || !target) return undefined;
  if (graph.kindOf(connection) === "condition") {
    const conditions = graph.conditionsOf(source);
    const quests = graph.questsReading(target).map((quest): Root => ({ id: quest.id, kind: "quest-condition" }));
    const refusedBy = (gate: FlowPageNode) =>
      gateRefusal(graph.rootsOf(gate), conditions, (node) => node === source && gate === target);
    return firstRefusal(quests, conditions, runs) ?? firstOf(graph.gatesReading(target), refusedBy);
  }
  if (graph.inputKind(connection) !== "execution") return undefined;
  const roots = graph.rootsOf(source);
  const running = graph.runsAfter(target);
  const refusedBy = (gate: FlowPageNode) => {
    const conditions = graph.conditionsOf(gate).filter((node) => node !== gate);
    const grouped = graph.groupedConditionsOf(gate);
    return gateRefusal(roots, conditions, (node) => !grouped.has(node));
  };
  return firstRefusal(roots, running, runs) ?? firstOf(running.filter(isGate), refusedBy);
}

function verdict(reason: Incompatibility | undefined): ConnectionCheck {
  return reason ? { compatible: false, reason } : COMPATIBLE;
}

/**
 * The compatibility check: a connection is compatible when every node downstream of it can run under every Root
 * upstream of it. It reads only the page it is given, and it judges the Vocabulary, never the port types, which
 * `canConnectFlowPorts` owns.
 *
 * Downstream and upstream follow execution edges only. A condition is read, not run: what feeds a Quest's condition
 * input must be in the `quest-condition` Vocabulary, and what feeds an If / Else must be a condition that every Root
 * upstream of that If / Else can read (`vocabularyReads`).
 *
 * A chain with no Root upstream is compatible, and so is an edge whose endpoint is not on the page.
 * The cost of one call is linear in the size of the page. `connection` need not be on the page.
 */
export function checkConnection(
  page: CompatibilityPage<ProposedConnection>,
  connection: ProposedConnection,
): ConnectionCheck {
  return verdict(incompatibilityOf(new PageGraph(page.nodes, page.edges), connection));
}

export interface IncompatibleConnection<E extends ProposedConnection> {
  edge: E;
  reason: Incompatibility;
}

function incompatibleAmong<E extends ProposedConnection>(graph: PageGraph, edges: readonly E[]) {
  return edges.flatMap((edge): IncompatibleConnection<E>[] => {
    const reason = incompatibilityOf(graph, edge);
    return reason ? [{ edge, reason }] : [];
  });
}

/** The connections of the page that are incompatible, in page order, each with its reason. */
export function incompatibleConnections<E extends ProposedConnection>(
  page: CompatibilityPage<E>,
): IncompatibleConnection<E>[] {
  return incompatibleAmong(new PageGraph(page.nodes, page.edges), page.edges);
}

function nextToDrop<E extends ProposedConnection>(flagged: readonly IncompatibleConnection<E>[]) {
  const joinsRefused = ({ edge, reason }: IncompatibleConnection<E>) =>
    reason.nodeId === edge.target || reason.nodeId === edge.source;
  return flagged.find(joinsRefused) ?? flagged.at(-1);
}

/** An If / Else reads one condition: the `added` edges that bring it another, on top of `held` and of each other. */
function repeatedConditions<E extends ProposedConnection>(
  graph: PageGraph,
  held: readonly ProposedConnection[],
  added: readonly E[],
): E[] {
  const fed = new Set(held.filter((edge) => graph.feedsGate(edge)).map((edge) => edge.target));
  return added.filter((edge) => {
    if (!graph.feedsGate(edge)) return false;
    if (fed.has(edge.target)) return true;
    fed.add(edge.target);
    return false;
  });
}

/**
 * The pasted edges that stay when the ones that make the page incompatible are dropped. The edge that joins the
 * refused node to its chain goes first, else the last one in paste order, and the rest are judged again. Of the
 * conditions that remain on one If / Else, the first stays.
 */
export function filterCompatibleEdges<E extends ProposedConnection>(
  page: CompatibilityPage<E>,
  pasted: readonly E[],
): E[] {
  let kept = [...pasted];
  for (;;) {
    const graph = new PageGraph(page.nodes, [...page.edges, ...kept]);
    const culprit = nextToDrop(incompatibleAmong(graph, kept));
    if (!culprit) {
      const repeated = new Set(repeatedConditions(graph, page.edges, kept));
      return kept.filter((edge) => !repeated.has(edge));
    }
    kept = kept.filter((edge) => edge !== culprit.edge);
  }
}

function endpointIdentity(node: FlowPageNode | undefined): string {
  if (!node) return "";
  const entry =
    node.nodeType === EXTENSION_ENTRY_NODE_TYPE
      ? [node.config.extensionId, node.config.entryId, flowPageNodeSpecFor(node)?.category]
      : [];
  return [node.nodeType, rootKindOf(node), ...entry].join("\0");
}

/**
 * A connection is the same one across two versions of a page when it joins the same two nodes through the same two
 * ports and both nodes are still what they were. Its id does not matter: a page that is saved again with new edge
 * ids has gained nothing, and an edge that keeps its id but is pointed elsewhere has gained a connection.
 */
function connectionKeys(page: CompatibilityPage<ProposedConnection>): string[] {
  const nodes = new Map(page.nodes.map((entry) => [entry.id, entry]));
  return page.edges.map((edge) =>
    [
      edge.source,
      endpointIdentity(nodes.get(edge.source)),
      edge.sourcePort ?? "out",
      edge.target,
      endpointIdentity(nodes.get(edge.target)),
      edge.targetPort ?? "in",
    ].join("\0"),
  );
}

function splitGained<E extends ProposedConnection>(
  previous: CompatibilityPage<ProposedConnection> | null,
  next: CompatibilityPage<E>,
): { held: E[]; gained: E[] } {
  const left = new Map<string, number>();
  for (const key of previous ? connectionKeys(previous) : []) left.set(key, (left.get(key) ?? 0) + 1);
  const keys = connectionKeys(next);
  const held: E[] = [];
  const gained: E[] = [];
  for (const [index, edge] of next.edges.entries()) {
    const key = keys[index] ?? "";
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    (count > 0 ? held : gained).push(edge);
  }
  return { held, gained };
}

/**
 * The connections `next` gains over `previous` that bring an If / Else a second condition. Joining conditions is
 * the work of All and Any: an If / Else that holds two would read only one of them.
 */
export function repeatedNewConditions<E extends ProposedConnection>(
  previous: CompatibilityPage<ProposedConnection> | null,
  next: CompatibilityPage<E>,
): E[] {
  const { held, gained } = splitGained(previous, next);
  return repeatedConditions(new PageGraph(next.nodes, next.edges), held, gained);
}

/**
 * The incompatible connections that `next` gains over `previous`, in page order, each with its reason; `null` is a
 * page that did not exist, so all of its connections are new. A connection `previous` already had is never judged,
 * even when it is incompatible, so an old page stays editable. The new connections are judged against the whole of
 * `next`, so a new edge that joins an old chain is checked against everything that chain now reaches.
 */
export function incompatibleNewConnections<E extends ProposedConnection>(
  previous: CompatibilityPage<ProposedConnection> | null,
  next: CompatibilityPage<E>,
): IncompatibleConnection<E>[] {
  return incompatibleAmong(new PageGraph(next.nodes, next.edges), splitGained(previous, next).gained);
}
