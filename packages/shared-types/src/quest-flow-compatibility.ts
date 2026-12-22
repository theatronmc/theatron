import { sha256 } from "@noble/hashes/sha256";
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

/** Recognize the actual guided template, independently of completeness and authoring latch. */
export function classifyFlowQuests(pages: readonly SemanticFlowPage[]): QuestCompatibility[] {
  const locations = pages.flatMap((page) => page.nodes.map((node) => ({ pageId: page.pageId, node })));
  const byId = new Map(locations.map((entry) => [entry.node.id, entry]));
  const edges = pages.flatMap((page) => page.edges.map((edge) => ({ pageId: page.pageId, edge })));
  const inputs = new Map<string, typeof edges>();
  const outputs = new Map<string, typeof edges>();
  for (const entry of edges) {
    const incoming = inputs.get(entry.edge.target) ?? [];
    incoming.push(entry);
    inputs.set(entry.edge.target, incoming);
    const outgoing = outputs.get(entry.edge.source) ?? [];
    outgoing.push(entry);
    outputs.set(entry.edge.source, outgoing);
  }
  const incoming = (id: string, port?: string) =>
    (inputs.get(id) ?? []).filter(({ edge }) => !port || edge.targetPort === port);
  const outgoing = (id: string, port?: string) =>
    (outputs.get(id) ?? []).filter(({ edge }) => !port || edge.sourcePort === port);
  return locations
    .filter(({ node }) => node.nodeType === "quest")
    .map(({ pageId, node: quest }) => {
      const reasons: QuestCompatibilityReason[] = [];
      const issue = (nodeId: string, message: string) => {
        if (!reasons.some((reason) => reason.nodeId === nodeId && reason.message === message))
          reasons.push({ nodeId, pageId: byId.get(nodeId)?.pageId ?? pageId, message });
      };
      const objectives = locations.filter(
        ({ node }) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === quest.id,
      );
      for (const { node } of objectives) {
        if (isGenericObjectiveNode(node.nodeType)) issue(node.id, "This custom Objective needs advanced editing.");
        if (node.config.tracking === "external")
          issue(node.id, "This Objective uses an expanded Global Flow sequence and needs advanced editing.");
      }
      const checkedPredicates = new Set<string>();
      const pure = (nodeId: string, visited = new Set<string>()): void => {
        if (visited.has(nodeId)) {
          issue(nodeId, "The condition contains a cycle.");
          return;
        }
        if (checkedPredicates.has(nodeId)) return;
        checkedPredicates.add(nodeId);
        const node = byId.get(nodeId)?.node;
        if (!node) {
          issue(nodeId, "The condition node does not exist.");
          return;
        }
        if (!["condition.comparison", "condition.all", "condition.any", "condition.not"].includes(node.nodeType)) {
          issue(nodeId, "This predicate needs editing in the Flow.");
          return;
        }
        const next = new Set([...visited, nodeId]);
        for (const { edge } of incoming(nodeId)) pure(edge.source, next);
      };
      const conditionPort = (nodeId: string, port: string) => {
        for (const { edge } of incoming(nodeId, port)) pure(edge.source);
      };
      conditionPort(quest.id, "activeWhen");
      const completion = incoming(quest.id, "completedWhen");
      if (!objectives.length) conditionPort(quest.id, "completedWhen");
      else if (completion.length) {
        const group = completion.length === 1 ? byId.get(completion[0]!.edge.source)?.node : undefined;
        if (!group || group.nodeType !== "condition.all")
          issue(quest.id, "The completion is not the guided conjunction of the Objectives.");
        else {
          const inputs = incoming(group.id);
          const sources = inputs.map(({ edge }) => byId.get(edge.source)?.node);
          const objectiveIds = inputs.map(({ edge }, index) => {
            const source = sources[index];
            if (source?.nodeType === "condition.objective-completed" && edge.sourcePort === "condition")
              return source.config.objectiveRef;
            if (source && isQuestObjectiveNode(source.nodeType) && edge.sourcePort === "completed") return source.id;
            return undefined;
          });
          if (
            outgoing(group.id).some(({ edge }) => edge.target !== quest.id || edge.targetPort !== "completedWhen") ||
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
              outgoing(source.id).some(({ edge }) => edge.target !== group.id)
            )
              issue(source.id, "The completion reference is shared with other conditions.");
        }
      } else issue(quest.id, "The Objectives are disconnected from the Quest completion conjunction.");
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
      const chain = projectQuestRewardChain(pages, pageId, quest.id);
      for (const diagnostic of chain.diagnostics) {
        const match = /\.nodes\.([^.]*)\./.exec(diagnostic.path);
        issue(match?.[1] ?? quest.id, diagnostic.message);
      }
      // Keep raw authored topology for an advanced summary, including unsupported branches.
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
      while (pending.length) {
        const id = pending.pop()!;
        if (executionSeen.has(id)) continue;
        executionSeen.add(id);
        includeInputs(id);
        if (byId.get(id)?.node.nodeType !== "quest") pending.push(...outgoing(id).map(({ edge }) => edge.target));
      }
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
    });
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
