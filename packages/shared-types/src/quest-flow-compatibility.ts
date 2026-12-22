import { sha256 } from "@noble/hashes/sha2";
import type { FlowPageBody, FlowPageNode } from "./flow";
import type { SemanticFlowPage } from "./quest-flow-conditions";
import { projectQuestRewardChain } from "./quest-flow-rewards";
import { isGenericObjectiveNode, isQuestObjectiveNode } from "./quest-objectives";

export interface QuestCompatibilityReason {
  pageId: string;
  nodeId: string;
  message: string;
}
export interface QuestCompatibility {
  questKey: string;
  nodeId: string;
  pageId: string;
  status: "simple-compatible" | "advanced";
  reasons: QuestCompatibilityReason[];
  graph: {
    nodes: Array<{ pageId: string; node: Pick<FlowPageNode, "id" | "nodeType" | "config"> }>;
    edges: Array<{ pageId: string; edge: FlowPageBody["edges"][number] }>;
  };
}
export interface QuestAdvancedTransition {
  questKey: string;
  proposalHash: string;
  rootPageId: string;
  expectedRootLockVersion: number;
  expectedBookLockVersion: number;
}

type CompatibilityNode = SemanticFlowPage["nodes"][number];
type CompatibilityLocation = { pageId: string; node: CompatibilityNode };
type CompatibilityEdge = { pageId: string; edge: FlowPageBody["edges"][number] };

interface CompatibilityGraph {
  locations: CompatibilityLocation[];
  byId: Map<string, CompatibilityLocation>;
  edges: CompatibilityEdge[];
  incoming: (id: string, port?: string) => CompatibilityEdge[];
  outgoing: (id: string, port?: string) => CompatibilityEdge[];
}

type ReportReason = (nodeId: string, message: string) => void;

function indexCompatibilityGraph(pages: readonly SemanticFlowPage[]): CompatibilityGraph {
  const locations = pages.flatMap((page) => page.nodes.map((node) => ({ pageId: page.pageId, node })));
  const byId = new Map(locations.map((entry) => [entry.node.id, entry]));
  const edges = pages.flatMap((page) => page.edges.map((edge) => ({ pageId: page.pageId, edge })));
  const inputs = new Map<string, CompatibilityEdge[]>();
  const outputs = new Map<string, CompatibilityEdge[]>();
  for (const entry of edges) {
    const incoming = inputs.get(entry.edge.target) ?? [];
    incoming.push(entry);
    inputs.set(entry.edge.target, incoming);
    const outgoing = outputs.get(entry.edge.source) ?? [];
    outgoing.push(entry);
    outputs.set(entry.edge.source, outgoing);
  }
  return {
    locations,
    byId,
    edges,
    incoming: (id, port) => (inputs.get(id) ?? []).filter(({ edge }) => !port || edge.targetPort === port),
    outgoing: (id, port) => (outputs.get(id) ?? []).filter(({ edge }) => !port || edge.sourcePort === port),
  };
}

/** Recognize the actual guided template, independently of completeness and authoring latch. */
export function classifyFlowQuests(pages: readonly SemanticFlowPage[]): QuestCompatibility[] {
  const graph = indexCompatibilityGraph(pages);
  return graph.locations
    .filter(({ node }) => node.nodeType === "quest")
    .map(({ pageId, node: quest }) => classifyQuest(pages, graph, pageId, quest));
}

function classifyQuest(
  pages: readonly SemanticFlowPage[],
  graph: CompatibilityGraph,
  pageId: string,
  quest: CompatibilityNode,
): QuestCompatibility {
  const { locations, edges } = graph;
  const reasons: QuestCompatibilityReason[] = [];
  const issue: ReportReason = (nodeId, message) => {
    if (!reasons.some((reason) => reason.nodeId === nodeId && reason.message === message))
      reasons.push({ nodeId, pageId: graph.byId.get(nodeId)?.pageId ?? pageId, message });
  };
  const objectives = locations.filter(
    ({ node }) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === quest.id,
  );
  for (const { node } of objectives) {
    if (isGenericObjectiveNode(node.nodeType)) issue(node.id, "This custom Objective needs advanced editing.");
    if (node.config.tracking === "external")
      issue(node.id, "This Objective uses an expanded Global Flow sequence and needs advanced editing.");
  }
  const conditionPort = conditionPortChecker(graph, issue);
  conditionPort(quest.id, "activeWhen");
  const completion = graph.incoming(quest.id, "completedWhen");
  if (!objectives.length) conditionPort(quest.id, "completedWhen");
  else if (completion.length) checkCompletionConjunction(graph, quest, objectives, completion, issue);
  else issue(quest.id, "The Objectives are disconnected from the Quest completion conjunction.");
  checkObjectiveMembership(objectives, conditionPort, issue);
  const chain = projectQuestRewardChain(pages, pageId, quest.id);
  for (const diagnostic of chain.diagnostics) {
    const match = /\.nodes\.([^.]*)\./.exec(diagnostic.path);
    issue(match?.[1] ?? quest.id, diagnostic.message);
  }
  const included = includedAuthoredNodeIds(graph, quest, objectives, issue);
  return {
    questKey: String(quest.config.questKey),
    nodeId: quest.id,
    pageId,
    status: reasons.length ? "advanced" : "simple-compatible",
    reasons,
    graph: {
      nodes: locations.filter(({ node }) => included.has(node.id)),
      edges: edges.filter(({ edge }) => included.has(edge.source) && included.has(edge.target)),
    },
  };
}

function conditionPortChecker(graph: CompatibilityGraph, issue: ReportReason): (nodeId: string, port: string) => void {
  const checkedPredicates = new Set<string>();
  const pure = (nodeId: string, visited = new Set<string>()): void => {
    if (visited.has(nodeId)) {
      issue(nodeId, "The condition contains a cycle.");
      return;
    }
    if (checkedPredicates.has(nodeId)) return;
    checkedPredicates.add(nodeId);
    const node = graph.byId.get(nodeId)?.node;
    if (!node) {
      issue(nodeId, "The condition node does not exist.");
      return;
    }
    if (!["condition.comparison", "condition.all", "condition.any", "condition.not"].includes(node.nodeType)) {
      issue(nodeId, "This predicate needs editing in the Flow.");
      return;
    }
    const next = new Set([...visited, nodeId]);
    for (const { edge } of graph.incoming(nodeId)) pure(edge.source, next);
  };
  return (nodeId, port) => {
    for (const { edge } of graph.incoming(nodeId, port)) pure(edge.source);
  };
}

function checkCompletionConjunction(
  graph: CompatibilityGraph,
  quest: CompatibilityNode,
  objectives: CompatibilityLocation[],
  completion: CompatibilityEdge[],
  issue: ReportReason,
): void {
  const [only] = completion;
  const group = completion.length === 1 && only ? graph.byId.get(only.edge.source)?.node : undefined;
  if (!group || group.nodeType !== "condition.all") {
    issue(quest.id, "The completion is not the guided conjunction of the Objectives.");
    return;
  }
  const inputs = graph.incoming(group.id);
  const sources = inputs.map(({ edge }) => graph.byId.get(edge.source)?.node);
  const objectiveIds = inputs.map(({ edge }, index) => {
    const source = sources[index];
    if (source?.nodeType === "condition.objective-completed" && edge.sourcePort === "condition")
      return source.config.objectiveRef;
    if (source && isQuestObjectiveNode(source.nodeType) && edge.sourcePort === "completed") return source.id;
    return undefined;
  });
  if (
    graph.outgoing(group.id).some(({ edge }) => edge.target !== quest.id || edge.targetPort !== "completedWhen") ||
    inputs.some(({ edge }) => edge.targetPort !== "conditions") ||
    objectiveIds.some((id) => typeof id !== "string") ||
    objectiveIds.length !== objectives.length ||
    new Set(objectiveIds).size !== objectiveIds.length ||
    objectives.some(({ node }) => !objectiveIds.includes(node.id))
  )
    issue(group.id, "The Objectives conjunction was customized.");
  for (const source of sources)
    if (
      source?.nodeType === "condition.objective-completed" &&
      graph.outgoing(source.id).some(({ edge }) => edge.target !== group.id)
    )
      issue(source.id, "The completion reference is shared with other conditions.");
}

function checkObjectiveMembership(
  objectives: CompatibilityLocation[],
  conditionPort: (nodeId: string, port: string) => void,
  issue: ReportReason,
): void {
  const identities = new Set<string>();
  const orders = new Set<unknown>();
  for (const { node } of objectives) {
    if (identities.has(String(node.config.key)) || orders.has(node.config.order))
      issue(node.id, "The Objectives membership is not unique.");
    identities.add(String(node.config.key));
    orders.add(node.config.order);
    conditionPort(node.id, "visibleWhen");
    if (node.nodeType === "objective.condition") conditionPort(node.id, "completedWhen");
    if (isGenericObjectiveNode(node.nodeType)) conditionPort(node.id, "requirements");
  }
}

/** Keep raw authored topology for an advanced summary, including unsupported branches. */
function includedAuthoredNodeIds(
  graph: CompatibilityGraph,
  quest: CompatibilityNode,
  objectives: CompatibilityLocation[],
  issue: ReportReason,
): Set<string> {
  const { locations, byId, incoming, outgoing } = graph;
  const included = new Set<string>();
  const includeInputs = (id: string) => {
    if (included.has(id)) return;
    included.add(id);
    for (const { edge } of incoming(id)) includeInputs(edge.source);
    const node = byId.get(id)?.node;
    if (node?.nodeType === "condition.objective-completed" && typeof node.config.objectiveRef === "string")
      includeInputs(node.config.objectiveRef);
  };
  includeInputs(quest.id);
  for (const { node } of objectives) includeInputs(node.id);
  for (const { node } of locations) {
    if (
      (node.nodeType === "condition.all" && node.config.managedQuestRef === quest.id) ||
      (node.nodeType === "condition.objective-completed" &&
        objectives.some((objective) => objective.node.id === node.config.objectiveRef))
    )
      includeInputs(node.id);
  }
  const pending = outgoing(quest.id, "completed").map(({ edge }) => edge.target);
  for (const { node } of locations.filter(
    ({ node }) => node.nodeType === "event.quest-completed" && node.config.questRef === quest.id,
  )) {
    issue(node.id, "The consequence uses an explicit On Quest Completed reference and needs editing in the Flow.");
    includeInputs(node.id);
    pending.push(...outgoing(node.id, "out").map(({ edge }) => edge.target));
  }
  const executionSeen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (executionSeen.has(id)) continue;
    executionSeen.add(id);
    includeInputs(id);
    if (byId.get(id)?.node.nodeType !== "quest") pending.push(...outgoing(id).map(({ edge }) => edge.target));
  }
  return included;
}

function semanticGraph(quest: QuestCompatibility | undefined): unknown {
  if (!quest) return null;
  return {
    nodes: quest.graph.nodes
      .map(({ node }) => ({
        id: node.id,
        nodeType: node.nodeType,
        config: Object.fromEntries(
          Object.entries(node.config)
            .filter(([key]) => key !== "label")
            .sort(([a], [b]) => a.localeCompare(b)),
        ),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: quest.graph.edges
      .map(({ edge }) => [edge.source, edge.sourcePort, edge.target, edge.targetPort])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonical(child)]),
    );
  return value;
}
export function questAdvancedTransitions(
  before: readonly SemanticFlowPage[],
  after: readonly SemanticFlowPage[],
  advancedQuestKeys: readonly string[] = [],
): Array<QuestCompatibility & { proposalHash: string }> {
  const previous = new Map(classifyFlowQuests(before).map((quest) => [quest.questKey, quest]));
  const next = new Map(classifyFlowQuests(after).map((quest) => [quest.questKey, quest]));
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((key) => {
    const oldQuest = previous.get(key);
    const newQuest = next.get(key);
    if (advancedQuestKeys.includes(key) || (oldQuest?.status !== "advanced" && newQuest?.status !== "advanced"))
      return [];
    const oldGraph = semanticGraph(oldQuest);
    const newGraph = semanticGraph(newQuest);
    if (JSON.stringify(canonical(oldGraph)) === JSON.stringify(canonical(newGraph))) return [];
    // A current advanced edit always has a new advanced projection. The persistent
    // Book latch handles subsequent edits and deletion/recreation, so there is no
    // historical unlatched graph fallback here.
    if (!newQuest || newQuest.status !== "advanced") return [];
    const quest = newQuest;
    const value = JSON.stringify(canonical([oldGraph, newGraph]));
    const proposalHash = [...sha256(new TextEncoder().encode(value))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return [{ ...quest, proposalHash }];
  });
}
