import { sha256 } from "@noble/hashes/sha256";
import type { AuthoringResourceDiagnostic, FlowBookBody } from "./authoring";
import {
  FLOW_EXECUTION_BUDGET,
  flowPageNodeSpec,
  type FlowActionRecoveryClass,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
} from "./flow";
import { FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY } from "./flow-capabilities";
import type { StoryCondition } from "./story";
import { canonicalJson } from "./runtime-snapshot";
import { flowGateCondition } from "./quest-flow-conditions";

/** Version of the provider-neutral completion-plan payload, not the authoring Page schema. */
export const QUEST_COMPLETION_PLAN_SCHEMA_VERSION = 1 as const;
/** Runtime resource version consumed by the Flow module for the executable Book. */
export const FLOW_BOOK_RUNTIME_RESOURCE_VERSION = 3 as const;
/** Runtime resource version consumed by the Quest module for one-shot completion. */
export const QUEST_RUNTIME_RESOURCE_VERSION = 4 as const;

export const QUEST_COMPLETION_PLAN_ACTION_TYPES = [
  "action.variable-set",
  "action.quest-reward-item",
  "action.quest-reward-experience",
  "action.message",
  "action.player-give-item",
  "action.player-give-experience",
  "action.player-teleport",
  "action.player-effect",
  "action.player-sound",
  "action.command",
] as const;

const QUEST_COMPLETION_PLAN_CONDITION_TYPES = new Set([
  "condition.comparison",
  "condition.all",
  "condition.any",
  "condition.not",
  "condition.gate",
]);

export type QuestCompletionPlanActionType = (typeof QUEST_COMPLETION_PLAN_ACTION_TYPES)[number];

export interface QuestCompletionPlanEntryPoint {
  kind: "quest-completed" | "on-quest-completed";
  nodeId: string;
  pageId: string;
}

export interface QuestCompletionPlanNode {
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  pageId: string;
  pageLabel: string;
  requiredCapabilities: string[];
  recoveryClass?: FlowActionRecoveryClass;
  /** Runtime Story predicates are evaluated against current state at branch execution. */
  conditions?: Record<string, StoryCondition>;
}

export interface QuestCompletionPlanEdge extends FlowPageEdge {
  sourcePageId: string;
  targetPageId: string;
}

/** Immutable, provider-neutral graph authorized by one durable Quest completion occurrence. */
export interface QuestCompletionPlan {
  schemaVersion: typeof QUEST_COMPLETION_PLAN_SCHEMA_VERSION;
  planId: string;
  questKey: string;
  questNodeId: string;
  rootPageId: string;
  entryPoints: QuestCompletionPlanEntryPoint[];
  nodes: QuestCompletionPlanNode[];
  edges: QuestCompletionPlanEdge[];
  requiredCapabilities: string[];
  executionBudget: typeof FLOW_EXECUTION_BUDGET;
}

export interface QuestCompletionPlanCompilation {
  executable: boolean;
  plans: QuestCompletionPlan[];
  requiredCapabilities: string[];
  diagnostics: AuthoringResourceDiagnostic[];
}

export interface QuestCompletionPlanRuntimePayload {
  planId: string;
  schemaVersion: number;
  questKey: string;
  planVersion: number;
  deploymentId: string;
  graph: Record<string, unknown>;
  actions: Array<{
    key: string;
    nodeType: string;
    recoveryClass: FlowActionRecoveryClass;
    config: Record<string, unknown>;
  }>;
  requiredCapabilities: string[];
}

/** Integrity hash for the frozen runtime payload carried by a Quest latch. */
export function questCompletionPlanContentHash(
  payload: Omit<QuestCompletionPlanRuntimePayload, "contentHash">,
): string {
  return [...sha256(new TextEncoder().encode(canonicalJson(payload)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Stable occurrence identity for the one-shot cycle (there is deliberately no reset counter). */
export function questCompletionOccurrenceId(storyNamespace: string, playerUuid: string, questKey: string): string {
  return `quest-completion-occurrence:v1:${digest([storyNamespace, playerUuid, questKey, "cycle:0"])}`;
}

/** Stable per-node causation identity used when the same occurrence is resumed. */
export function questCompletionActionCausationId(planId: string, occurrenceId: string, nodeId: string): string {
  return `quest-completion-action:v1:${digest([planId, occurrenceId, nodeId])}`;
}

/** Compile every Quest's completed output and explicit cross-Page completion subscriptions. */
export function compileQuestCompletionPlans(
  book: FlowBookBody,
  pages: readonly FlowPageBody[],
): QuestCompletionPlanCompilation {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const plans: QuestCompletionPlan[] = [];
  const requiredCapabilities = new Set<string>();
  const byPageId = new Map(pages.map((page) => [page.pageId, page]));
  const pageEntries = new Map(book.pages.map((entry) => [entry.id, entry]));
  const locations = pages.flatMap((page) => page.nodes.map((node) => ({ page, node })));
  const byNodeId = new Map(locations.map((location) => [location.node.id, location]));
  const issue = (code: string, path: string, message: string, details: Record<string, unknown> = {}) =>
    diagnostics.push({ code: `flow-book.${code}`, path, message, details });

  for (const bookPage of book.pages) {
    const page = byPageId.get(bookPage.id);
    if (!page) continue;
    for (const quest of page.nodes
      .filter((node) => node.nodeType === "quest")
      .sort((a, b) => a.id.localeCompare(b.id))) {
      const questKey = typeof quest.config.questKey === "string" ? quest.config.questKey : "";
      if (!questKey) continue;
      const questPath = `pages.${page.pageId}.nodes.${quest.id}`;
      const entryPoints: QuestCompletionPlanEntryPoint[] = [
        { kind: "quest-completed", nodeId: quest.id, pageId: page.pageId },
      ];
      const seeds = [quest.id];
      for (const location of locations
        .filter(({ node }) => node.nodeType === "event.quest-completed" && node.config.questRef === quest.id)
        .sort((a, b) => a.node.id.localeCompare(b.node.id))) {
        entryPoints.push({ kind: "on-quest-completed", nodeId: location.node.id, pageId: location.page.pageId });
        seeds.push(location.node.id);
      }

      const included = new Set<string>(seeds);
      const queue = [...seeds];
      const edgesForPage = (pageId: string) => byPageId.get(pageId)?.edges ?? [];
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const nodeId = queue[cursor]!;
        const location = byNodeId.get(nodeId);
        if (!location) continue;
        const nodeSpec = flowPageNodeSpec(location.node.nodeType);
        for (const edge of edgesForPage(location.page.pageId)) {
          const source = location.page.nodes.find((candidate) => candidate.id === edge.source);
          const target = location.page.nodes.find((candidate) => candidate.id === edge.target);
          if (!source || !target) continue;
          const sourcePort = flowPageNodeSpec(source.nodeType)?.ports.find((port) => port.id === edge.sourcePort);
          const targetPort = flowPageNodeSpec(target.nodeType)?.ports.find((port) => port.id === edge.targetPort);
          if (!sourcePort || !targetPort) continue;
          const followsExecution =
            edge.source === nodeId && sourcePort.kind === "execution" && targetPort.kind === "execution";
          // The Quest node owns activation/completion predicates; those inputs are not
          // part of the post-completion Action plan.
          const suppliesInput =
            nodeId !== quest.id &&
            edge.target !== quest.id &&
            included.has(edge.target) &&
            sourcePort.kind !== "execution" &&
            targetPort.kind !== "execution";
          if (!followsExecution && !suppliesInput) continue;
          const next = followsExecution ? edge.target : edge.source;
          if (!included.has(next)) {
            included.add(next);
            queue.push(next);
          }
        }
        if (!nodeSpec && nodeId !== quest.id)
          issue(
            "completion-node-unsupported",
            `${questPath}.nodeType`,
            "The completion plan contains an unregistered node.",
            { questKey, nodeId, nodeType: location.node.nodeType },
          );
      }

      const selectedLocations = [...included]
        .map((id) => byNodeId.get(id))
        .filter((location): location is { page: FlowPageBody; node: FlowPageNode } => !!location);
      const selectedIds = new Set(selectedLocations.map(({ node }) => node.id));
      const selectedPages = [...new Map(selectedLocations.map(({ page }) => [page.pageId, page])).values()];
      const selectedEdges = selectedPages
        .flatMap((page) =>
          (page.edges as FlowPageEdge[])
            .filter((edge) => selectedIds.has(edge.source) && selectedIds.has(edge.target))
            .map((edge) => ({ ...edge, sourcePageId: page.pageId, targetPageId: page.pageId })),
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      const locationsById = new Map(selectedLocations.map((location) => [location.node.id, location]));
      const orderedIds: string[] = [];
      const ordered = new Set<string>();
      const visitSelected = (nodeId: string): void => {
        if (ordered.has(nodeId) || !selectedIds.has(nodeId)) return;
        ordered.add(nodeId);
        orderedIds.push(nodeId);
        for (const edge of selectedEdges
          .filter(
            (candidate) =>
              candidate.source === nodeId &&
              ["completed", "out", "else"].includes(candidate.sourcePort) &&
              candidate.targetPort === "in",
          )
          .sort((a, b) => a.target.localeCompare(b.target) || a.id.localeCompare(b.id)))
          visitSelected(edge.target);
      };
      for (const entryPoint of entryPoints.sort(
        (a, b) => a.kind.localeCompare(b.kind) || a.nodeId.localeCompare(b.nodeId),
      ))
        visitSelected(entryPoint.nodeId);
      for (const location of [...selectedLocations].sort((a, b) => a.node.id.localeCompare(b.node.id)))
        visitSelected(location.node.id);
      const selected = orderedIds.map((id) => locationsById.get(id)!).filter(Boolean);
      const executionNodes = selected.filter(
        ({ node }) =>
          node.nodeType === "quest" ||
          flowPageNodeSpec(node.nodeType)?.category === "event" ||
          flowPageNodeSpec(node.nodeType)?.category === "action" ||
          node.nodeType === "condition.gate",
      );
      if (executionNodes.length > FLOW_EXECUTION_BUDGET)
        issue(
          "completion-budget-exceeded",
          questPath,
          `The completion plan exceeds the budget of ${FLOW_EXECUTION_BUDGET} schedulable nodes.`,
          { questKey, budget: FLOW_EXECUTION_BUDGET, nodes: executionNodes.length },
        );

      const nodeById = new Map(selected.map(({ node }) => [node.id, node]));
      const graphCapabilities = new Set<string>([FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY]);
      const compiledNodes: QuestCompletionPlanNode[] = [];
      let hasCycle = false;
      const executionEdges = selectedEdges.filter((edge) => {
        const source = nodeById.get(edge.source);
        const target = nodeById.get(edge.target);
        const sourcePort =
          source && flowPageNodeSpec(source.nodeType)?.ports.find((port) => port.id === edge.sourcePort);
        const targetPort =
          target && flowPageNodeSpec(target.nodeType)?.ports.find((port) => port.id === edge.targetPort);
        return sourcePort?.kind === "execution" && targetPort?.kind === "execution";
      });
      const indegree = new Map(selected.map(({ node }) => [node.id, 0]));
      const outgoing = new Map<string, string[]>();
      for (const edge of executionEdges) {
        indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
        outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
      }
      const topo = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
      for (let cursor = 0; cursor < topo.length; cursor++) {
        for (const target of outgoing.get(topo[cursor]!) ?? []) {
          indegree.set(target, indegree.get(target)! - 1);
          if (indegree.get(target) === 0) topo.push(target);
        }
      }
      if (topo.length !== selected.length) {
        hasCycle = true;
        issue("completion-plan-cycle", questPath, "The completion plan contains a cycle.", { questKey });
      }

      for (const { page: owner, node } of selected) {
        const spec = flowPageNodeSpec(node.nodeType);
        const textKey =
          node.nodeType === "action.command" ? "command" : node.nodeType === "action.message" ? "message" : undefined;
        if (textKey && (typeof node.config[textKey] !== "string" || !node.config[textKey].trim())) {
          issue(
            "completion-action-incomplete",
            `${owner.pageId}.nodes.${node.id}.config.${textKey}`,
            "Complete the action text before publishing.",
            { questKey, pageId: owner.pageId, nodeId: node.id },
          );
        }
        if (node.id !== quest.id && node.nodeType !== "event.quest-completed") {
          if (spec?.category === "action" && !isSupportedCompletionAction(node.nodeType)) {
            issue(
              "completion-action-unsupported",
              `${owner.pageId}.nodes.${node.id}.nodeType`,
              "This Action is not supported in completion plans.",
              { questKey, nodeId: node.id, nodeType: node.nodeType },
            );
          } else if (spec?.category === "condition" && !QUEST_COMPLETION_PLAN_CONDITION_TYPES.has(node.nodeType)) {
            issue(
              "completion-node-unsupported",
              `${owner.pageId}.nodes.${node.id}.nodeType`,
              "This condition is not supported in completion plans.",
              { questKey, nodeId: node.id, nodeType: node.nodeType },
            );
          } else if (node.nodeType === "quest") {
            issue(
              "completion-node-unsupported",
              `${owner.pageId}.nodes.${node.id}.nodeType`,
              "A Quest other than the root cannot enter the completion plan.",
              { questKey, nodeId: node.id, nodeType: node.nodeType },
            );
          } else if (spec?.category === "event" || !spec) {
            issue(
              "completion-node-unsupported",
              `${owner.pageId}.nodes.${node.id}.nodeType`,
              "A completion plan can start only from the Quest or from On Quest Completed and must contain supported nodes.",
              { questKey, nodeId: node.id, nodeType: node.nodeType },
            );
          }
        }
        const capabilities = [...(spec?.requiredCapabilities ?? [])].sort((a, b) => a.localeCompare(b));
        for (const capability of capabilities) graphCapabilities.add(capability);
        const compiledConditions: Record<string, StoryCondition> = {};
        if (node.nodeType === "condition.gate") {
          const condition = flowGateCondition(pages, owner.pageId, node, diagnostics);
          if (condition) {
            compiledConditions.condition = condition;
          } else {
            issue(
              "completion-condition-invalid",
              `${owner.pageId}.nodes.${node.id}.config.condition`,
              "Complete the If / Else condition.",
              { questKey, pageId: owner.pageId, nodeId: node.id },
            );
          }
        }
        const recoveryClass = spec?.recoveryClass;
        if (spec?.category === "action" && isSupportedCompletionAction(node.nodeType) && !recoveryClass)
          issue(
            "completion-recovery-missing",
            `${owner.pageId}.nodes.${node.id}.nodeType`,
            "Every Action in the plan must declare an engine-owned recovery class.",
            { questKey, nodeId: node.id, nodeType: node.nodeType },
          );
        compiledNodes.push({
          id: node.id,
          nodeType: node.nodeType,
          config: node.config,
          pageId: owner.pageId,
          pageLabel: pageEntries.get(owner.pageId)?.label ?? owner.pageId,
          requiredCapabilities: capabilities,
          ...(recoveryClass ? { recoveryClass } : {}),
          ...(Object.keys(compiledConditions).length ? { conditions: compiledConditions } : {}),
        });
      }

      const planWithoutId: Omit<QuestCompletionPlan, "planId"> = {
        schemaVersion: QUEST_COMPLETION_PLAN_SCHEMA_VERSION,
        questKey,
        questNodeId: quest.id,
        rootPageId: page.pageId,
        entryPoints: entryPoints.sort((a, b) => a.kind.localeCompare(b.kind) || a.nodeId.localeCompare(b.nodeId)),
        nodes: compiledNodes,
        edges: selectedEdges,
        requiredCapabilities: [...graphCapabilities].sort((a, b) => a.localeCompare(b)),
        executionBudget: FLOW_EXECUTION_BUDGET,
      };
      const planId = questCompletionPlanId(planWithoutId);
      const plan = { ...planWithoutId, planId };
      plans.push(plan);
      for (const capability of plan.requiredCapabilities) requiredCapabilities.add(capability);
      if (hasCycle) continue;
    }
  }

  plans.sort((a, b) => a.questKey.localeCompare(b.questKey) || a.planId.localeCompare(b.planId));
  return {
    executable: plans.length > 0 && diagnostics.length === 0,
    plans,
    requiredCapabilities: [...requiredCapabilities].sort((a, b) => a.localeCompare(b)),
    diagnostics,
  };
}

export function questCompletionPlanId(plan: Omit<QuestCompletionPlan, "planId">): string {
  const identity = {
    schemaVersion: plan.schemaVersion,
    questKey: plan.questKey,
    questNodeId: plan.questNodeId,
    rootPageId: plan.rootPageId,
    entryPoints: plan.entryPoints,
    nodes: plan.nodes.map((node) => ({
      id: node.id,
      nodeType: node.nodeType,
      pageId: node.pageId,
      config: withoutLabel(node.config),
      requiredCapabilities: node.requiredCapabilities,
      ...(node.recoveryClass ? { recoveryClass: node.recoveryClass } : {}),
      ...(node.conditions ? { conditions: node.conditions } : {}),
    })),
    edges: plan.edges.map((edge) => [
      edge.sourcePageId,
      edge.source,
      edge.sourcePort,
      edge.targetPageId,
      edge.target,
      edge.targetPort,
      ...(edge.waitSeconds ? [edge.waitSeconds] : []),
    ]),
    requiredCapabilities: plan.requiredCapabilities,
    executionBudget: plan.executionBudget,
  };
  return `quest-completion-plan:v${QUEST_COMPLETION_PLAN_SCHEMA_VERSION}:${digest([canonicalJson(identity)])}`;
}

function isSupportedCompletionAction(nodeType: string): nodeType is QuestCompletionPlanActionType {
  return (QUEST_COMPLETION_PLAN_ACTION_TYPES as readonly string[]).includes(nodeType);
}

function withoutLabel(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config)
      .filter(([key]) => key !== "label")
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

function digest(parts: readonly string[]): string {
  const value = parts.map((part) => `${new TextEncoder().encode(part).byteLength}:${part}`).join("|");
  return [...sha256(new TextEncoder().encode(value))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
