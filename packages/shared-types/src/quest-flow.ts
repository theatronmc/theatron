import { flowConditionForPort, type SemanticFlowPage } from "./quest-flow-conditions";
import { isQuestSidebarFormat, type QuestSidebarFormat } from "./quest-sidebar-format";
import {
  generatedObjectiveVariable,
  GENERIC_OBJECTIVE_NODE_SPEC,
  isGenericObjectiveNode,
  isQuestObjectiveTarget,
  QUEST_OBJECTIVE_TARGET_LIMITS,
  isQuestObjectiveNode,
  objectiveProgressCondition,
  questObjectiveNodeId,
  objectiveNodeConfig,
  QUEST_OBJECTIVE_NODE_TYPES,
  SMART_OBJECTIVE_NODE_SPECS,
  smartObjectiveType,
  validObjectiveConfig,
  objectiveRuntimeFields,
  type FlowQuestObjective,
  type QuestObjectiveProgress,
  type SmartObjectiveType,
} from "./quest-objectives";
import { analyzeStoryCondition, isStrictStoryCondition, type QuestReward, type StoryCondition } from "./story";
import { questRewardBundleIssues } from "./quest-rewards";
import type { QuestCompletionPlan } from "./quest-completion-plan";
import {
  questRewardFromNode,
  isQuestRewardNode,
  QUEST_REWARD_NODE_SPECS,
  projectQuestRewardChain,
  updateQuestRewardChain,
  validQuestRewardConfig,
} from "./quest-flow-rewards";
import { classifyFlowQuests, type QuestCompatibility } from "./quest-flow-compatibility";
import { FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY } from "./flow-capabilities";
import type { FlowPageBody, FlowPageEdge, FlowPageNode, FlowPageNodeSpec } from "./flow";
import type {
  AuthoringResourceDiagnostic,
  CharacterPageComponentDetail,
  CompositionComponentDetail,
  CreateCompositionComponentInput,
  CapturedFlowBook,
  FlowBookComponentDetail,
  FlowPageComponentDetail,
  StoryAuthoringResourceSummary,
} from "./authoring";
import { compareCodeUnits } from "./code-unit-order";

export interface FlowQuestDraft extends Record<string, unknown> {
  objectiveMode?: "any-order" | "sequential";
  title: string;
  publicAlias: string;
  completionDisplay?: string;
  sidebarFormat?: QuestSidebarFormat;
  activation?: StoryCondition;
  completion?: StoryCondition;
  objectives: FlowQuestObjective[];
  rewards: QuestReward[];
}
export interface ProjectedFlowQuest {
  nodeId: string;
  pageId: string;
  questKey: string;
  body: FlowQuestDraft;
  diagnostics: AuthoringResourceDiagnostic[];
  mode?: "simple" | "advanced";
  compatibility?: QuestCompatibility;
  summary?: QuestCompatibility["graph"];
}
export interface QuestFlowAuthoringProjection {
  book: FlowBookComponentDetail | null;
  /** The book's gameplay pages, where Quests live. */
  pages: FlowPageComponentDetail[];
  /** The book's character pages — NPC and place pages — for its own edits: deleting their chapter, renaming a page (Sprint 154c, 155b). */
  characterPages: CharacterPageComponentDetail[];
  quests: ProjectedFlowQuest[];
  storyResources: StoryAuthoringResourceSummary[];
  variables?: CompositionComponentDetail[];
}

const output = {
  id: "condition",
  label: "Condition",
  direction: "output",
  kind: "condition",
  valueType: "boolean",
  multiple: true,
} as const;
const CONDITION_NODE_PRESENTATION = {
  comparison: { label: "Condition", hint: "Compares a story state with the chosen value." },
  all: { label: "All true", hint: "Returns Yes only when all the connected conditions are true." },
  any: { label: "At least one true", hint: "Returns Yes when one or more connected conditions are true." },
  not: { label: "Invert result", hint: "Turns Yes into No and No into Yes for the connected condition." },
} as const;
function conditionNodeLabel(condition: StoryCondition): string {
  if (condition.op === "and") return CONDITION_NODE_PRESENTATION.all.label;
  if (condition.op === "or") return CONDITION_NODE_PRESENTATION.any.label;
  if (condition.op === "not") return CONDITION_NODE_PRESENTATION.not.label;
  return CONDITION_NODE_PRESENTATION.comparison.label;
}
export const QUEST_FLOW_NODE_SPECS: readonly FlowPageNodeSpec[] = [
  GENERIC_OBJECTIVE_NODE_SPEC,
  ...SMART_OBJECTIVE_NODE_SPECS,
  ...QUEST_REWARD_NODE_SPECS,
  {
    type: "event.quest-completed",
    label: "Quest completed",
    hint: "Starts consequences when the Quest is completed, even from another Page.",
    category: "event",
    defaultConfig: { label: "Quest completed", questRef: null },
    referenceInputs: [{ configKey: "questRef", label: "Quest", acceptsNodeTypes: ["quest"], required: true }],
    requiredCapabilities: [FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY],
    ports: [
      { id: "out", label: "When completed", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "condition.objective-completed",
    label: "Objective reference",
    hint: "Adapter the system creates when the completion and the Objective live on different Pages.",
    category: "condition",
    defaultConfig: { label: "Objective reference", objectiveRef: null },
    referenceInputs: [
      { configKey: "objectiveRef", label: "Objective", acceptsNodeTypes: QUEST_OBJECTIVE_NODE_TYPES, required: true },
    ],
    ports: [{ ...output, label: "Result" }],
  },
  {
    type: "quest",
    label: "Quest",
    hint: "A mission activated and completed through Conditions.",
    category: "data",
    defaultConfig: {
      label: "New Quest",
      title: "",
      questKey: "quest:unassigned",
      publicAlias: "unassigned",
      completionDisplay: "",
    },
    ports: [
      {
        id: "activeWhen",
        label: "Active when",
        direction: "input",
        kind: "condition",
        valueType: "boolean",
        required: true,
      },
      {
        id: "completedWhen",
        label: "Complete when",
        direction: "input",
        kind: "condition",
        valueType: "boolean",
        required: true,
      },
      { id: "completed", label: "Completed", direction: "output", kind: "execution", valueType: "flow" },
    ],
  },
  {
    type: "condition.comparison",
    ...CONDITION_NODE_PRESENTATION.comparison,
    category: "condition",
    defaultConfig: { label: CONDITION_NODE_PRESENTATION.comparison.label, condition: null },
    variableAccess: "condition",
    requiredCapabilities: ["story-state"],
    ports: [{ ...output, label: "Result" }],
  },
  ...(["all", "any", "not"] as const).map((kind): FlowPageNodeSpec => ({
    type: `condition.${kind}`,
    ...CONDITION_NODE_PRESENTATION[kind],
    category: "condition",
    requiredCapabilities: ["story-state"],
    defaultConfig: { label: CONDITION_NODE_PRESENTATION[kind].label },
    ...(kind === "all"
      ? { referenceInputs: [{ configKey: "managedQuestRef", label: "Managed Quest", acceptsNodeTypes: ["quest"] }] }
      : {}),
    ports: [
      {
        id: kind === "not" ? "operand" : "conditions",
        label: kind === "not" ? "Condition" : "Conditions",
        direction: "input",
        kind: "condition",
        valueType: "boolean",
        multiple: kind !== "not",
        required: true,
      },
      { ...output, label: "Result" },
    ],
  })),
];

export function validQuestFlowConfig(nodeType: string, config: Record<string, unknown>): boolean | undefined {
  const objective = validObjectiveConfig(nodeType, config);
  if (objective !== undefined) return objective;
  const reward = validQuestRewardConfig(nodeType, config);
  if (reward !== undefined) return reward;
  if (nodeType === "quest")
    return (
      Object.keys(config)
        .filter((key) => key !== "sidebarFormat" && key !== "objectiveMode")
        .sort(compareCodeUnits)
        .join(",") === "completionDisplay,label,publicAlias,questKey,title" &&
      (config.objectiveMode === undefined ||
        config.objectiveMode === "any-order" ||
        config.objectiveMode === "sequential") &&
      (config.sidebarFormat === undefined || isQuestSidebarFormat(config.sidebarFormat)) &&
      typeof config.title === "string" &&
      config.title.length <= 128 &&
      typeof config.questKey === "string" &&
      /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(config.questKey) &&
      typeof config.publicAlias === "string" &&
      /^[a-z][a-z0-9_]{0,63}$/.test(config.publicAlias) &&
      typeof config.completionDisplay === "string" &&
      config.completionDisplay.length <= 256
    );
  if (nodeType === "event.quest-completed")
    return (
      Object.keys(config).sort(compareCodeUnits).join(",") === "label,questRef" &&
      typeof config.label === "string" &&
      config.label.trim().length > 0 &&
      config.label.length <= 160 &&
      typeof config.questRef === "string" &&
      config.questRef.length > 0
    );
  if (nodeType === "condition.comparison")
    return (
      Object.keys(config).sort(compareCodeUnits).join(",") === "condition,label" &&
      (config.condition === null ||
        (isStrictStoryCondition(config.condition) && "left" in (config.condition as StoryCondition)))
    );
  return undefined;
}

type SemanticPage = SemanticFlowPage;
/** Same lossless projection feeds the guided editor and the transitional runtime compiler. */
export function projectFlowQuests(
  pages: readonly SemanticPage[],
  advancedQuestKeys: readonly string[] = [],
  completionPlans?: readonly QuestCompletionPlan[],
): ProjectedFlowQuest[] {
  const compatibility = classifyFlowQuests(pages);
  return pages.flatMap((page) =>
    page.nodes
      .filter((node) => node.nodeType === "quest")
      .map((quest) => {
        const diagnostics: AuthoringResourceDiagnostic[] = [];
        const issue = (nodeId: string, field: string, message: string) =>
          diagnostics.push({
            code: "compile.quest.flow-incomplete",
            path: `pages.${page.pageId}.nodes.${nodeId}.${field}`,
            message,
            details: { pageId: page.pageId, nodeId, questKey: quest.config.questKey },
          });
        const activation = flowConditionForPort(pages, page.pageId, quest.id, "activeWhen", true, diagnostics);
        const completion = flowConditionForPort(pages, page.pageId, quest.id, "completedWhen", true, diagnostics);
        const objectiveNodes = pages
          .flatMap((owner) =>
            owner.nodes
              .filter((node) => isQuestObjectiveNode(node.nodeType) && node.config.questRef === quest.id)
              .map((node) => ({ owner, node })),
          )
          .sort(
            (a, b) => Number(a.node.config.order) - Number(b.node.config.order) || a.node.id.localeCompare(b.node.id),
          );
        const objectiveKeys = new Set<string>();
        const objectiveOrders = new Set<number>();
        const objectives = objectiveNodes.map(({ owner, node }) => {
          const body = objectiveRuntimeFields(node.nodeType, node.config);
          if (objectiveKeys.has(body.key) || objectiveOrders.has(Number(node.config.order)))
            diagnostics.push({
              code: "compile.quest.objective-membership-duplicate",
              path: `pages.${owner.pageId}.nodes.${node.id}.config`,
              message: "An Objective's identity and order must be unique in the Quest.",
            });
          objectiveKeys.add(body.key);
          objectiveOrders.add(Number(node.config.order));
          const visibleWhen = flowConditionForPort(pages, owner.pageId, node.id, "visibleWhen", false, diagnostics);
          const completedWhen = isGenericObjectiveNode(node.nodeType)
            ? flowConditionForPort(pages, owner.pageId, node.id, "requirements", true, diagnostics)
            : node.nodeType === "objective.condition"
              ? flowConditionForPort(pages, owner.pageId, node.id, "completedWhen", true, diagnostics)
              : undefined;
          const progress = isGenericObjectiveNode(node.nodeType)
            ? objectiveProgress(owner, node, quest.config.questKey, diagnostics)
            : undefined;
          return {
            ...body,
            ...(visibleWhen ? { visibleWhen } : {}),
            ...(completedWhen ? { completedWhen } : {}),
            ...(progress ? { progress } : {}),
          };
        });
        if (!String(quest.config.title ?? "").trim()) issue(quest.id, "config.title", "The Quest title is required.");
        // The guided editor requires a simple chain. Runtime rewards instead belong to the
        // validated completion plan, which can contain branches and other supported actions.
        const plan = completionPlans?.find((plan) => plan.questNodeId === quest.id);
        const rewardNodes = plan?.nodes.filter((node) => isQuestRewardNode(node.nodeType));
        const rewards = rewardNodes
          ? {
              rewards: rewardNodes.map(questRewardFromNode),
              diagnostics: questRewardBundleIssues(rewardNodes.map(questRewardFromNode)).map((error) => {
                const node = typeof error.path[0] === "number" ? rewardNodes[error.path[0]] : undefined;
                const configSuffix = error.path.length > 1 ? `.${error.path.slice(1).join(".")}` : "";
                return {
                  code: "compile.quest.reward-bundle-invalid",
                  path: node
                    ? `pages.${node.pageId}.nodes.${node.id}.config${configSuffix}`
                    : `pages.${page.pageId}.nodes.${quest.id}.completed`,
                  message: error.message,
                };
              }),
            }
          : projectQuestRewardChain(pages, page.pageId, quest.id);
        diagnostics.push(...rewards.diagnostics);
        const classification = compatibility.find((entry) => entry.nodeId === quest.id)!;
        return {
          nodeId: quest.id,
          pageId: page.pageId,
          questKey: String(quest.config.questKey),
          diagnostics,
          compatibility: classification,
          summary: classification.graph,
          mode:
            advancedQuestKeys.includes(String(quest.config.questKey)) || classification.status === "advanced"
              ? "advanced"
              : "simple",
          body: {
            title: String(quest.config.title),
            publicAlias: String(quest.config.publicAlias),
            ...(quest.config.objectiveMode
              ? { objectiveMode: quest.config.objectiveMode as FlowQuestDraft["objectiveMode"] }
              : {}),
            ...(isQuestSidebarFormat(quest.config.sidebarFormat)
              ? { sidebarFormat: structuredClone(quest.config.sidebarFormat) }
              : {}),
            ...(String(quest.config.completionDisplay).trim()
              ? { completionDisplay: String(quest.config.completionDisplay).trim() }
              : {}),
            ...(activation ? { activation } : {}),
            ...(completion ? { completion } : {}),
            objectives,
            rewards: rewards.rewards,
          },
        };
      }),
  );
}

export type ObjectiveProgressResolution =
  | { ok: true; progress: QuestObjectiveProgress }
  | { ok: false; reason: "not-a-requirement" | "unsupported-comparison" | "target-out-of-range"; message: string };

/**
 * A generic Objective's `progressRef` names one of its own Requirements: a `gte` comparison whose left
 * operand is the count and whose right operand is the target (ADR-0135). Node identity stops here;
 * the runtime receives operands. Integer typing needs the Variable definitions and is checked at publication.
 */
export function resolveObjectiveProgress(
  page: SemanticPage,
  objectiveId: string,
  ref: string,
): ObjectiveProgressResolution {
  if (
    !page.edges.some(
      (edge) =>
        edge.source === ref &&
        edge.sourcePort === "condition" &&
        edge.target === objectiveId &&
        edge.targetPort === "requirements",
    )
  ) {
    return {
      ok: false,
      reason: "not-a-requirement",
      message: "Progress must be a Condition connected to this Objective's Requirements.",
    };
  }
  const source = page.nodes.find((node) => node.id === ref);
  const condition =
    source?.nodeType === "condition.comparison" && isStrictStoryCondition(source.config.condition)
      ? (source.config.condition as StoryCondition)
      : undefined;
  if (
    !condition ||
    condition.op !== "gte" ||
    (condition.left.kind !== "variable" && condition.left.kind !== "external")
  ) {
    return {
      ok: false,
      reason: "unsupported-comparison",
      message: 'Progress needs a "greater than or equal" comparison between a story state and its target.',
    };
  }
  if (condition.right.kind === "literal" && !isQuestObjectiveTarget(condition.right.value)) {
    return {
      ok: false,
      reason: "target-out-of-range",
      message: `The Progress numeric target must be an integer between ${QUEST_OBJECTIVE_TARGET_LIMITS.min} and ${QUEST_OBJECTIVE_TARGET_LIMITS.max.toLocaleString("en-US")}.`,
    };
  }
  return { ok: true, progress: { current: structuredClone(condition.left), target: structuredClone(condition.right) } };
}

/** The Requirement comparisons a generic Objective could show as progress, in edge order. */
export function objectiveProgressCandidates(page: SemanticPage, objectiveId: string): string[] {
  const sources = page.edges
    .filter((edge) => edge.target === objectiveId && edge.targetPort === "requirements")
    .map((edge) => edge.source);
  return [...new Set(sources)].filter((id) => resolveObjectiveProgress(page, objectiveId, id).ok);
}

function objectiveProgress(
  owner: SemanticPage,
  objective: SemanticPage["nodes"][number],
  questKey: unknown,
  diagnostics: AuthoringResourceDiagnostic[],
): QuestObjectiveProgress | undefined {
  const ref = objective.config.progressRef;
  if (typeof ref !== "string" || !ref) return;
  const resolution = resolveObjectiveProgress(owner, objective.id, ref);
  if (resolution.ok) return resolution.progress;
  diagnostics.push({
    code: "compile.quest.objective-progress-invalid",
    path: `pages.${owner.pageId}.nodes.${objective.id}.config.progressRef`,
    message: resolution.message,
    details: { pageId: owner.pageId, nodeId: objective.id, questKey, progressRef: ref, reason: resolution.reason },
  });
}

export function capturedFlowQuests(book?: CapturedFlowBook): ProjectedFlowQuest[] {
  return projectFlowQuests(book?.pages.map((page) => ({ ...page, pageId: page.id })) ?? [], [], book?.completionPlans);
}

export function createQuestFlowPage(input: {
  pageId: string;
  nodeId: string;
  questKey: string;
  body: FlowQuestDraft;
}): FlowPageBody {
  const page: FlowPageBody = {
    schemaVersion: 1,
    pageId: input.pageId,
    nodes: [
      {
        id: input.nodeId,
        nodeType: "quest",
        config: {
          label: input.body.title.trim() || "New Quest",
          title: input.body.title,
          questKey: input.questKey,
          publicAlias: input.body.publicAlias,
          completionDisplay: input.body.completionDisplay ?? "",
        },
        x: 600,
        y: 0,
      },
    ],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  const [questNode] = page.nodes;
  if (input.body.sidebarFormat && questNode) questNode.config.sidebarFormat = structuredClone(input.body.sidebarFormat);
  return updateQuestFlowPage(page, input.nodeId, input.body);
}

/** Single-Page convenience. The multi-Page command also returns generated Variable creates. */
export function updateQuestFlowPage(source: FlowPageBody, nodeId: string, body: FlowQuestDraft): FlowPageBody {
  const [page] = updateQuestFlowPages([source], nodeId, body).pages;
  if (!page) throw new Error("The Quest edit returned no Page.");
  return page;
}

export interface QuestFlowEditResult {
  pages: FlowPageBody[];
  generatedVariables: CreateCompositionComponentInput[];
}

export interface ExpandedObjectiveFlowResult {
  pages: FlowPageBody[];
  generatedNodeIds: string[];
  objectiveNodeId: string;
}

/**
 * Replace one supported smart Objective's tracking writer with an explicit
 * Event → active Quest gate → Variable Action sequence. The compact Objective
 * node remains as the durable reader/display identity and is marked external,
 * so the Quest runtime no longer subscribes a second writer. Expansion is
 * intentionally one way and idempotent.
 */
export function expandSmartObjectiveFlow(
  source: readonly FlowPageBody[],
  objectiveNodeId: string,
): ExpandedObjectiveFlowResult {
  const pages = structuredClone([...source]);
  const owner = pages.find((page) => page.nodes.some((node) => node.id === objectiveNodeId));
  const objective = owner?.nodes.find((node) => node.id === objectiveNodeId);
  const objectiveType = objective ? smartObjectiveType(objective.nodeType) : undefined;
  if (!owner || !objective || !objectiveType || objectiveType === "condition")
    throw new Error("This Objective cannot be expanded into basic nodes.");
  if (objective.config.tracking === "external") return { pages, generatedNodeIds: [], objectiveNodeId };
  const questId = typeof objective.config.questRef === "string" ? objective.config.questRef : "";
  const questLocation = pages
    .flatMap((page) => page.nodes.map((node) => ({ page, node })))
    .find(({ node }) => node.id === questId && node.nodeType === "quest");
  if (!questLocation) throw new Error("The Objective has no valid reference Quest.");
  const variableKey =
    objectiveType === "kill-entity" ? objective.config.progressVariableKey : objective.config.completionVariableKey;
  if (typeof variableKey !== "string" || !variableKey)
    throw new Error("Connect the Objective's progress Variable first.");
  const event = expansionEvent(objectiveType, objective.config);
  if (!event) throw new Error("This target is not supported by the global expansion.");
  const activationDiagnostics: AuthoringResourceDiagnostic[] = [];
  const activation = flowConditionForPort(
    pages,
    questLocation.page.pageId,
    questId,
    "activeWhen",
    true,
    activationDiagnostics,
  );
  if (!activation || activationDiagnostics.length > 0)
    throw new Error("The Quest must have a valid activation condition before the expansion.");
  const completion = flowConditionForPort(
    pages,
    questLocation.page.pageId,
    questId,
    "completedWhen",
    true,
    activationDiagnostics,
  );
  const visible = flowConditionForPort(
    pages,
    owner.pageId,
    objectiveNodeId,
    "visibleWhen",
    false,
    activationDiagnostics,
  );
  const objectiveComplete = objectiveProgressCondition(objective.nodeType, objective.config);
  if (!completion || !objectiveComplete || activationDiagnostics.length)
    throw new Error("Complete the Quest and Objective conditions before the expansion.");
  if (
    pages.some((page) =>
      page.nodes.some(
        (node) =>
          node.id !== objectiveNodeId &&
          smartObjectiveType(node.nodeType) &&
          (node.config.progressVariableKey === variableKey || node.config.completionVariableKey === variableKey),
      ),
    )
  )
    throw new Error(
      "The Variable is shared with other Objectives: the automatic expansion cannot preserve the same write.",
    );
  const eligibility: StoryCondition = {
    op: "and",
    conditions: [
      activation,
      { op: "not", condition: completion },
      ...(visible ? [visible] : []),
      { op: "not", condition: objectiveComplete },
    ],
  };
  try {
    analyzeStoryCondition(eligibility);
  } catch {
    throw new Error("The eligibility conditions exceed the Story limits: the expansion cannot keep them unchanged.");
  }
  const existingNodeIds = new Set(owner.nodes.map((node) => node.id));
  const baseX = objective.x;
  const baseY = objective.y;
  const eventNode: FlowPageNode = {
    id: crypto.randomUUID(),
    nodeType: event.nodeType,
    config: event.config,
    x: baseX - 520,
    y: baseY,
  };
  const gateNode: FlowPageNode = {
    id: crypto.randomUUID(),
    nodeType: "condition.gate",
    config: { label: "Quest active", condition: eligibility },
    x: baseX - 260,
    y: baseY,
  };
  const actionNode: FlowPageNode = {
    id: crypto.randomUUID(),
    nodeType: "action.variable-set",
    config: {
      label: objectiveType === "kill-entity" ? "Increase progress" : "Record completion",
      variableKey,
      operation: objectiveType === "kill-entity" ? "add" : "set",
      value: objectiveType === "kill-entity" ? 1 : true,
    },
    x: baseX,
    y: baseY,
  };
  owner.nodes.push(eventNode, gateNode, actionNode);
  owner.edges.push(
    { id: crypto.randomUUID(), source: eventNode.id, sourcePort: "out", target: gateNode.id, targetPort: "in" },
    { id: crypto.randomUUID(), source: gateNode.id, sourcePort: "out", target: actionNode.id, targetPort: "in" },
  );
  objective.config = { ...objective.config, tracking: "external" };
  const generated = owner.nodes.filter((node) => !existingNodeIds.has(node.id));
  for (const node of generated)
    node.authoringMetadata = { expandedObjective: { questNodeId: questId, objectiveNodeId } };
  return { pages, generatedNodeIds: generated.map((node) => node.id), objectiveNodeId };
}

function expansionEvent(
  type: Exclude<SmartObjectiveType, "condition">,
  config: Record<string, unknown>,
): { nodeType: string; config: Record<string, unknown> } | undefined {
  if (type === "kill-entity" && typeof config.entityType === "string")
    return {
      nodeType: "event.entity-kill",
      config: { label: "Entity kill", eventType: "entity.kill", entityType: config.entityType },
    };
  if (type === "interact-npc" && typeof config.npcKey === "string")
    return {
      nodeType: "event.npc-interaction",
      config: { label: "NPC interaction", eventType: "npc.interaction", npcKey: config.npcKey },
    };
  if (
    type === "reach-location" &&
    config.target &&
    typeof config.target === "object" &&
    (config.target as Record<string, unknown>).kind === "region" &&
    typeof (config.target as Record<string, unknown>).key === "string"
  )
    return {
      nodeType: "event.region-enter",
      config: {
        label: "Region enter",
        eventType: "region.enter",
        regionKey: (config.target as Record<string, string>).key,
      },
    };
  return undefined;
}

type QuestObjectiveLocation = { page: FlowPageBody; node: FlowPageNode };

interface QuestEditState {
  nodeId: string;
  quest: FlowPageNode;
  rootPage: FlowPageBody;
  before: ProjectedFlowQuest;
  previousObjectives: QuestObjectiveLocation[];
  nextIds: Set<string>;
  generatedVariables: CreateCompositionComponentInput[];
}

/** Edits the same saved nodes on their current Pages, preserving every unrelated node. */
export function updateQuestFlowPages(
  source: readonly FlowPageBody[],
  nodeId: string,
  body: FlowQuestDraft,
): QuestFlowEditResult {
  const pages = structuredClone([...source]);
  const rootPage = pages.find((page) => page.nodes.some((node) => node.id === nodeId && node.nodeType === "quest"));
  const quest = rootPage?.nodes.find((node) => node.id === nodeId);
  if (!rootPage || !quest) throw new Error("Quest not found in the Book.");
  const before = projectFlowQuests(pages).find((entry) => entry.nodeId === nodeId)!;
  const previousObjectives = pages.flatMap((page) =>
    page.nodes
      .filter((node) => smartObjectiveType(node.nodeType) && node.config.questRef === nodeId)
      .map((node) => ({ page, node })),
  );
  const completionEdges = rootPage.edges.filter(
    (edge) => edge.target === nodeId && edge.targetPort === "completedWhen",
  );
  const managed = resolveManagedConjunction(rootPage, nodeId, body, previousObjectives, completionEdges);
  const editingObjectives = body.objectives.length > 0 || previousObjectives.length > 0 || !!managed;
  if (editingObjectives && !managed && completionEdges.length)
    throw new Error("The custom completion needs editing in the Flow. It cannot be replaced automatically.");
  if (managed) assertManagedConjunctionIsGuided(pages, rootPage, managed, previousObjectives);
  if (quest.config.publicAlias !== body.publicAlias) throw new Error("The saved Quest's alias is stable.");
  quest.config = {
    ...quest.config,
    label: body.title.trim() || "New Quest",
    title: body.title,
    completionDisplay: body.completionDisplay ?? "",
  };
  if (body.objectiveMode) quest.config.objectiveMode = body.objectiveMode;
  else delete quest.config.objectiveMode;
  replaceCondition(rootPage, nodeId, "activeWhen", body.activation, before.body.activation);
  if (!editingObjectives) replaceCondition(rootPage, nodeId, "completedWhen", body.completion, before.body.completion);
  const state: QuestEditState = {
    nodeId,
    quest,
    rootPage,
    before,
    previousObjectives,
    nextIds: new Set<string>(),
    generatedVariables: [],
  };
  for (const [order, original] of body.objectives.entries()) applyQuestObjective(state, original, order);
  if (editingObjectives) connectObjectivesToCompletion(state, pages, managed);
  removeDroppedObjectives(state, pages);
  updateQuestRewardChain(pages, rootPage.pageId, nodeId, body.rewards);
  placeGeneratedNodes(pages, source);
  return { pages, generatedVariables: state.generatedVariables };
}

function resolveManagedConjunction(
  rootPage: FlowPageBody,
  nodeId: string,
  body: FlowQuestDraft,
  previousObjectives: QuestObjectiveLocation[],
  completionEdges: FlowPageEdge[],
): FlowPageNode | undefined {
  const [completionEdge] = completionEdges;
  const managed =
    completionEdges.length === 1 && completionEdge
      ? rootPage.nodes.find(
          (node) =>
            node.id === completionEdge.source &&
            node.nodeType === "condition.all" &&
            (previousObjectives.length > 0 || node.config.managedQuestRef === nodeId),
        )
      : undefined;
  if (!managed || previousObjectives.length > 0 || body.objectives.length > 0 || !body.completion) return managed;
  if (rootPage.edges.some((edge) => edge.target === managed.id))
    throw new Error("The conjunction was customized: continue in the Flow.");
  const groupId = managed.id;
  rootPage.nodes = rootPage.nodes.filter((node) => node.id !== groupId);
  rootPage.edges = rootPage.edges.filter((edge) => edge.source !== groupId && edge.target !== groupId);
  return undefined;
}

function assertManagedConjunctionIsGuided(
  pages: FlowPageBody[],
  rootPage: FlowPageBody,
  managed: FlowPageNode,
  previousObjectives: QuestObjectiveLocation[],
): void {
  const inputs = rootPage.edges.filter((edge) => edge.target === managed.id);
  const represented = inputs.map((edge) => {
    const source = pages.flatMap((page) => page.nodes).find((node) => node.id === edge.source);
    if (source?.nodeType === "condition.objective-completed" && edge.sourcePort === "condition")
      return source.config.objectiveRef;
    if (source && isQuestObjectiveNode(source.nodeType) && edge.sourcePort === "completed") return source.id;
    return undefined;
  });
  if (
    inputs.some((edge) => edge.targetPort !== "conditions") ||
    represented.some((id) => typeof id !== "string") ||
    new Set(represented).size !== represented.length ||
    represented.some((id) => !previousObjectives.some(({ node }) => node.id === id))
  )
    throw new Error("The conjunction was customized: continue in the Flow.");
  for (const edge of inputs) {
    const source = pages.flatMap((page) => page.nodes).find((node) => node.id === edge.source);
    if (
      source?.nodeType === "condition.objective-completed" &&
      rootPage.edges.some((candidate) => candidate.source === source.id && candidate.target !== managed.id)
    )
      throw new Error("The Objective reference is shared: edit it in the Flow.");
  }
}

function applyQuestObjective(state: QuestEditState, original: FlowQuestObjective, order: number): void {
  const { nodeId, quest, rootPage, before, previousObjectives, nextIds, generatedVariables } = state;
  const previous = previousObjectives.find(({ node }) => node.config.key === original.key);
  const objectiveId = previous?.node.id ?? questObjectiveNodeId(nodeId, original.key);
  if (nextIds.has(objectiveId)) throw new Error("Duplicate Objective.");
  nextIds.add(objectiveId);
  const objective: FlowQuestObjective = {
    ...original,
    publicAlias: original.publicAlias || `objective_${objectiveId.replace("objective-", "")}`,
  };
  if (previous && previous.node.config.publicAlias !== objective.publicAlias)
    throw new Error("The saved Objective's alias is stable.");
  const variable = generatedObjectiveVariable(nodeId, objectiveId, objective);
  const variableField = objective.type === "kill-entity" ? "progressVariableKey" : "completionVariableKey";
  if (variable && !objective[variableField]) objective[variableField] = variable.key;
  if (variable && objective[variableField] === variable.key) generatedVariables.push(variable);
  const objectivePage = previous?.page ?? rootPage;
  const config = objectiveNodeConfig(nodeId, objective, order);
  if (previous && previous.node.nodeType !== `objective.${objective.type}`)
    throw new Error("To change family, create a new Objective.");
  const node: FlowPageNode = previous?.node ?? {
    id: objectiveId,
    nodeType: `objective.${objective.type}`,
    config,
    x: quest.x - 760,
    y: quest.y + 320 + order * 320,
  };
  node.config = config;
  if (!previous) objectivePage.nodes.push(node);
  const old = before.body.objectives.find((entry) => entry.key === objective.key);
  replaceCondition(objectivePage, objectiveId, "visibleWhen", objective.visibleWhen, old?.visibleWhen);
  if (objective.type === "condition")
    replaceCondition(objectivePage, objectiveId, "completedWhen", objective.completedWhen, old?.completedWhen);
}

function connectObjectivesToCompletion(
  state: QuestEditState,
  pages: FlowPageBody[],
  managed: FlowPageNode | undefined,
): void {
  const { nodeId, quest, rootPage, nextIds } = state;
  const group = managed ?? {
    id: crypto.randomUUID(),
    nodeType: "condition.all",
    config: { label: "All Objectives", managedQuestRef: nodeId },
    x: quest.x - 380,
    y: quest.y + 320,
  };
  if (!managed) {
    rootPage.nodes.push(group);
    rootPage.edges.push({
      id: crypto.randomUUID(),
      source: group.id,
      sourcePort: "condition",
      target: nodeId,
      targetPort: "completedWhen",
    });
  }
  const oldInputs = rootPage.edges.filter((edge) => edge.target === group.id);
  const oldAdapters = oldInputs
    .map((edge) =>
      rootPage.nodes.find((node) => node.id === edge.source && node.nodeType === "condition.objective-completed"),
    )
    .filter((node): node is FlowPageNode => !!node);
  rootPage.edges = rootPage.edges.filter(
    (edge) =>
      edge.target !== group.id &&
      !oldAdapters.some((adapter) => edge.source === adapter.id || edge.target === adapter.id),
  );
  rootPage.nodes = rootPage.nodes.filter((node) => !oldAdapters.some((adapter) => adapter.id === node.id));
  for (const id of nextIds) {
    const objectiveLocation = pages
      .flatMap((page) => page.nodes.map((node) => ({ page, node })))
      .find(({ node }) => node.id === id);
    if (!objectiveLocation) throw new Error("Objective not found in the Book.");
    if (objectiveLocation.page.pageId === rootPage.pageId) {
      rootPage.edges.push({
        id: crypto.randomUUID(),
        source: id,
        sourcePort: "completed",
        target: group.id,
        targetPort: "conditions",
      });
      continue;
    }
    const refId = crypto.randomUUID();
    rootPage.nodes.push({
      id: refId,
      nodeType: "condition.objective-completed",
      config: { label: "Objective reference", objectiveRef: id },
      x: group.x - 380,
      y: group.y,
    });
    rootPage.edges.push({
      id: crypto.randomUUID(),
      source: refId,
      sourcePort: "condition",
      target: group.id,
      targetPort: "conditions",
    });
  }
}

function removeDroppedObjectives(state: QuestEditState, pages: FlowPageBody[]): void {
  const { before, previousObjectives, nextIds } = state;
  for (const previous of previousObjectives.filter(({ node }) => !nextIds.has(node.id))) {
    if (
      pages.some(
        (page) =>
          page.nodes.some(
            (node) =>
              node.nodeType === "condition.objective-completed" && node.config.objectiveRef === previous.node.id,
          ) || page.edges.some((edge) => edge.source === previous.node.id),
      )
    )
      throw new Error("The Objective is still referenced by saved nodes.");
    const old = before.body.objectives.find((entry) => entry.key === previous.node.config.key);
    replaceCondition(previous.page, previous.node.id, "visibleWhen", undefined, old?.visibleWhen);
    replaceCondition(previous.page, previous.node.id, "completedWhen", undefined, old?.completedWhen);
    previous.page.nodes = previous.page.nodes.filter((node) => node.id !== previous.node.id);
  }
}

/** Generated cards must fit the canvas's 18rem cards. Never reposition authored nodes. */
function placeGeneratedNodes(pages: FlowPageBody[], source: readonly FlowPageBody[]): void {
  for (const page of pages) {
    const existingIds = new Set(source.find((entry) => entry.pageId === page.pageId)?.nodes.map((node) => node.id));
    const placed = page.nodes.filter((node) => existingIds.has(node.id));
    for (const node of page.nodes.filter((entry) => !existingIds.has(entry.id))) {
      while (placed.some((other) => Math.abs(node.x - other.x) < 320 && Math.abs(node.y - other.y) < 280))
        node.y += 320;
      placed.push(node);
    }
  }
}

function replaceCondition(
  page: FlowPageBody,
  nodeId: string,
  port: string,
  condition: StoryCondition | undefined,
  before: StoryCondition | undefined,
): void {
  if (JSON.stringify(before) === JSON.stringify(condition)) return;
  const targetNode = page.nodes.find((node) => node.id === nodeId)!;
  const remove = page.edges
    .filter((edge) => edge.target === nodeId && edge.targetPort === port)
    .map((edge) => edge.source);
  page.edges = page.edges.filter((edge) => !(edge.target === nodeId && edge.targetPort === port));
  for (let index = 0; index < remove.length; index++) {
    const id = remove[index];
    if (page.edges.some((edge) => edge.source === id)) continue;
    const removing = page.nodes.find((node) => node.id === id);
    if (
      !removing ||
      !["condition.comparison", "condition.all", "condition.any", "condition.not"].includes(removing.nodeType)
    )
      throw new Error("This condition needs editing in the Flow.");
    remove.push(...page.edges.filter((edge) => edge.target === id).map((edge) => edge.source));
    page.edges = page.edges.filter((edge) => edge.target !== id);
    page.nodes = page.nodes.filter((node) => node.id !== id);
  }
  const add = (value: StoryCondition, target: string, targetPort: string, depth: number): void => {
    const id = crypto.randomUUID();
    const type =
      value.op === "and"
        ? "condition.all"
        : value.op === "or"
          ? "condition.any"
          : value.op === "not"
            ? "condition.not"
            : "condition.comparison";
    const label = conditionNodeLabel(value);
    page.nodes.push({
      id,
      nodeType: type,
      config: type === "condition.comparison" ? { label, condition: value } : { label },
      x: targetNode.x - depth * 380,
      y: targetNode.y,
    });
    page.edges.push({ id: crypto.randomUUID(), source: id, sourcePort: "condition", target, targetPort });
    if ("conditions" in value) value.conditions.forEach((child) => add(child, id, "conditions", depth + 1));
    if ("condition" in value) add(value.condition, id, "operand", depth + 1);
  };
  if (condition) add(condition, nodeId, port, 1);
}
