import { questCompletionInvocation } from "./runtime-compilation/quest-completion-graphs.ts";
import {
  capturedFlowQuests,
  CONTENT_KIND,
  isQuestObjectiveNode,
  questCompletionPlanContentHash,
  QUEST_RUNTIME_RESOURCE_VERSION,
  smartObjectiveType,
  type AuthoringResourceDiagnostic,
  type CapturedFlowBook,
  type PublishCaptureCandidate,
  type QuestCompletionPlan,
  type QuestCompletionPlanRuntimePayload,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "./runtime-kind-compiler.registry.ts";
import { DEFAULT_QUEST_SIDEBAR_FORMAT } from "@apeyron-engineering/shared-types";

/** Transient compiler input, never a persisted or writable Quest document. */
export function withCompiledFlowQuests(candidate: PublishCaptureCandidate): PublishCaptureCandidate {
  return {
    ...candidate,
    composition: {
      ...candidate.composition,
      components: [
        ...candidate.composition.components.filter((row) => row.kind !== CONTENT_KIND.QUEST),
        ...compiledQuestComponents(candidate.flowBook),
      ],
    },
  };
}

/** One canonical Quest projection shared by publication and extension reference freezing. */
export function compiledQuestComponents(
  book: CapturedFlowBook | undefined,
): PublishCaptureCandidate["composition"]["components"] {
  const quests = capturedFlowQuests(book);
  const diagnostics = quests.flatMap((quest) => quest.diagnostics);
  const keys = new Set<string>();
  const plans = new Map((book?.completionPlans ?? []).map((plan) => [plan.questKey, plan]));
  const rewardOwners = new Map<string, string>();
  for (const plan of book?.completionPlans ?? [])
    for (const node of plan.nodes) {
      if (!node.nodeType.startsWith("action.quest-reward-")) continue;
      const owner = rewardOwners.get(node.id);
      if (owner && owner !== plan.questKey)
        diagnostics.push({
          code: "compile.quest.reward-owner-ambiguous",
          path: `pages.${node.pageId}.nodes.${node.id}`,
          message: "A reward must belong to exactly one Quest.",
        });
      rewardOwners.set(node.id, plan.questKey);
    }
  const progressOwners = new Map<string, typeof quests>();
  for (const quest of quests)
    for (const objective of quest.body.objectives) {
      const key = objective.progressVariableKey ?? objective.completionVariableKey;
      if (typeof key === "string") progressOwners.set(key, [...(progressOwners.get(key) ?? []), quest]);
    }
  for (const [key, owners] of progressOwners) {
    if (owners.length > 1 && owners.some((quest) => quest.body.objectiveMode === "sequential")) {
      const quest = owners.find((quest) => quest.body.objectiveMode === "sequential")!;
      diagnostics.push({
        code: "compile.quest.sequence-shared-progress",
        path: `pages.${quest.pageId}.nodes.${quest.nodeId}.config.objectiveMode`,
        message: `A sequence needs a separate progress variable for each objective: ${key} is shared.`,
      });
    }
  }
  for (const quest of quests) {
    if (keys.has(quest.questKey))
      diagnostics.push({
        code: "compile.quest.identity-collision",
        path: `pages.${quest.pageId}.nodes.${quest.nodeId}.config.questKey`,
        message: "The Quest key has more than one authored source.",
        details: { questKey: quest.questKey },
      });
    keys.add(quest.questKey);
    if (!plans.has(quest.questKey))
      diagnostics.push({
        code: "compile.quest.completion-plan-missing",
        path: `pages.${quest.pageId}.nodes.${quest.nodeId}`,
        message: "The Quest has no compiled completion plan.",
        details: { questKey: quest.questKey },
      });
  }
  if (diagnostics.length) throw new RuntimeCompilationError(diagnostics);
  return quests.map((quest) => {
    const plan = plans.get(quest.questKey)!;
    const body = Object.fromEntries(Object.entries(quest.body).filter(([field]) => field !== "rewards"));
    return {
      kind: CONTENT_KIND.QUEST,
      key: quest.questKey,
      label: quest.body.title,
      schemaVersion: QUEST_RUNTIME_RESOURCE_VERSION,
      body: {
        ...body,
        sidebarFormat: structuredClone(body.sidebarFormat ?? DEFAULT_QUEST_SIDEBAR_FORMAT),
        completionPlan: runtimeCompletionPlan(plan),
      },
    };
  });
}

/**
 * The Book carries the portable compiler shape; the Quest runtime receives a frozen wire copy
 * with the action descriptors and graph together. `flow-book` is the content-plan namespace, not
 * a deployment identity, so replacement never changes the one-shot occurrence key.
 */
function runtimeCompletionPlan(plan: QuestCompletionPlan): Record<string, unknown> {
  const graph = questCompletionInvocation(plan);
  const nodesById = new Map(plan.nodes.map((node) => [node.id, node]));
  const executionEdges = plan.edges
    .filter((edge) => ["completed", "out", "else"].includes(edge.sourcePort) && edge.targetPort === "in")
    .sort((a, b) => a.id.localeCompare(b.id));
  const orderedNodeIds: string[] = [];
  const visited = new Set<string>();
  const visit = (nodeId: string): void => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    orderedNodeIds.push(nodeId);
    for (const edge of executionEdges.filter((candidate) => candidate.source === nodeId)) visit(edge.target);
  };
  for (const entryPoint of [...plan.entryPoints].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.nodeId.localeCompare(b.nodeId),
  )) {
    visit(entryPoint.nodeId);
  }
  for (const node of plan.nodes) visit(node.id);
  const actions = orderedNodeIds
    .map((nodeId) => nodesById.get(nodeId))
    .filter((node): node is QuestCompletionPlan["nodes"][number] => !!node && node.nodeType.startsWith("action."))
    .map((node) => ({
      key: typeof node.config.key === "string" ? node.config.key : node.id,
      nodeType: node.nodeType,
      recoveryClass: node.recoveryClass as NonNullable<typeof node.recoveryClass>,
      config: node.config,
    }));
  const payload: QuestCompletionPlanRuntimePayload = {
    planId: plan.planId,
    schemaVersion: plan.schemaVersion,
    questKey: plan.questKey,
    planVersion: plan.schemaVersion,
    deploymentId: "flow-book",
    graph,
    actions,
    requiredCapabilities: plan.requiredCapabilities,
  };
  return { ...payload, contentHash: questCompletionPlanContentHash(payload) };
}

/** Validation of normalized runtime fields still points reviewers at the authored graph. */
export function attributeQuestFlowDiagnostics(
  book: CapturedFlowBook | undefined,
  diagnostics: AuthoringResourceDiagnostic[],
): AuthoringResourceDiagnostic[] {
  const quests =
    book?.pages.flatMap((page) =>
      page.nodes
        .filter((node) => node.nodeType === "quest")
        .map((node) => ({ pageId: page.id, nodeId: node.id, questKey: String(node.config.questKey) })),
    ) ?? [];
  return diagnostics.map((diagnostic) => {
    const quest = quests.find((entry) => diagnostic.path.startsWith(`quests.${entry.questKey}.`));
    if (!quest) return diagnostic;
    const field = diagnostic.path.slice(`quests.${quest.questKey}.`.length);
    const objectiveField = /^objectives\.(\d+)(?:\.(.*))?$/.exec(field);
    if (objectiveField) {
      // Same membership and order as projectFlowQuests, so objectives.N names the compiled Objective's own node.
      const objectives = book!.pages
        .flatMap((page) =>
          page.nodes
            .filter((node) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === quest.nodeId)
            .map((node) => ({ pageId: page.id, node })),
        )
        .sort(
          (a, b) => Number(a.node.config.order) - Number(b.node.config.order) || a.node.id.localeCompare(b.node.id),
        );
      const objective = objectives[Number(objectiveField[1])];
      if (objective) {
        // Compiled field names map back to the authored node: progress lives in config.progressRef.
        const compiledField = objectiveField[2] === "progress" ? "progressRef" : objectiveField[2];
        const target =
          compiledField ??
          (diagnostic.details?.progressKey
            ? objective.node.nodeType === "objective.kill-entity"
              ? "progressVariableKey"
              : "completionVariableKey"
            : "");
        // A generic Objective's completion is its Requirements port.
        const nodeField =
          target === "completedWhen" && !smartObjectiveType(objective.node.nodeType) ? "requirements" : target;
        const configField = nodeField ? `.${nodeField}` : "";
        const suffix = ["visibleWhen", "completedWhen", "requirements"].includes(nodeField)
          ? nodeField
          : `config${configField}`;
        return {
          ...diagnostic,
          path: `pages.${objective.pageId}.nodes.${objective.node.id}.${suffix}`,
          details: { ...diagnostic.details, ...quest, pageId: objective.pageId, nodeId: objective.node.id },
        };
      }
    }
    const target = field === "activation" ? "activeWhen" : field === "completion" ? "completedWhen" : `config.${field}`;
    return {
      ...diagnostic,
      path: `pages.${quest.pageId}.nodes.${quest.nodeId}.${target}`,
      details: { ...diagnostic.details, ...quest },
    };
  });
}
