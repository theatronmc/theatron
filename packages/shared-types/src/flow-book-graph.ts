import { EXTENSION_ENTRY_NODE_TYPE, extensionEntryNodeConfig, extensionEntryNodeRole } from "./flow-extension-node";
import { flowPageNodeSpecFor, isFlowPageExecutionEdge, triggerPlayerAttribution } from "./flow";
import { isFlowValueRef } from "./flow-values";
import { COMPOSITION_GRAPH_LIMITS } from "./composition/graph-contract";
import type { AuthoringResourceDiagnostic, FlowBookBody, FlowBookNodeIndexEntry, FlowVariableUsage } from "./authoring";
import {
  extractFlowNodeVariableUsages,
  flowActionConfigValueType,
  flowPageNodeSpec,
  canonicalRewardPolicy,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
} from "./flow";
import {
  storyConditionTypeIssue,
  storyConditionConstraintIssue,
  storyMutationValueDiagnostic,
  storyValueConstraintIssue,
} from "./story-diagnostics";
import { analyzeStoryCondition, isStrictStoryCondition } from "./story";
import type { StoryCondition } from "./story";
import { isQuestObjectiveNode, smartObjectiveType } from "./quest-objectives";
import { isQuestRewardNode } from "./quest-flow-rewards";
import { flowConditionForPort, flowGateCondition, isFlowGateConditionEdge } from "./quest-flow-conditions";
import type { BookPageBody } from "./composition/book-pages";
import { validateCompositionPage } from "./composition/page-graph";
import {
  NPC_PAGE_TRIGGERS,
  REGION_PAGE_TRIGGERS,
  POINT_PAGE_TRIGGERS,
  SPAWN_PAGE_TRIGGERS,
} from "./composition/page-triggers";
import { scanStoryVariableUsages } from "./story-variable-scan";
import { storyTextIssues, storyTextKeys } from "./story-text";
import { flowActionTextFields } from "./flow";
import {
  GLOBAL_GAMEPLAY_RUNTIME_CAPABILITY,
  globalGameplayEventConfigIssues,
  globalGameplayEventDescriptor,
  globalGameplayEventDescriptorForType,
  type GlobalGameplayEventType,
} from "./global-gameplay-events";
import type { FlowValueType } from "./flow";

export interface FlowBookReferenceUsage {
  sourcePageId: string;
  sourcePageLabel: string;
  sourceNodeId: string;
  sourceNodeLabel: string;
  configKey: string;
  targetNodeId: string;
}

export interface FlowBookGraphInspection {
  nodeIndex: FlowBookNodeIndexEntry[];
  references: FlowBookReferenceUsage[];
  variableUsages: FlowVariableUsage[];
  diagnostics: AuthoringResourceDiagnostic[];
}

type StoryResourceRows = readonly { key: string; kind: string; body: Record<string, unknown> }[];
type StoryBody = Record<string, unknown>;
type IssueReporter = (code: string, path: string, message: string, details: Record<string, unknown>) => void;
type BookPageEntry = FlowBookBody["pages"][number];

interface InspectionState {
  readonly book: FlowBookBody;
  readonly flowPages: FlowPageBody[];
  readonly storyResources: StoryResourceRows | undefined;
  readonly variables: Map<string, StoryBody>;
  readonly externals: Map<string, StoryBody>;
  readonly result: FlowBookGraphInspection;
  readonly questKeys: Set<string>;
  readonly budgets: {
    composition: { over: string; nodes: number; usages: number; spentNodes: number; spentUsages: number };
  };
  readonly issue: IssueReporter;
}

type Budget = keyof InspectionState["budgets"];

// A character page's interaction nodes need not carry a label.
const nodeLabel = (node: FlowPageNode) => (typeof node.config.label === "string" ? node.config.label : node.nodeType);
const compareNodesByLabel = (a: FlowPageNode, b: FlowPageNode) =>
  nodeLabel(a).localeCompare(nodeLabel(b)) || a.id.localeCompare(b.id);

function createInspectionState(
  book: FlowBookBody,
  pages: readonly BookPageBody[],
  storyResources: StoryResourceRows | undefined,
): InspectionState {
  const result: FlowBookGraphInspection = { nodeIndex: [], references: [], variableUsages: [], diagnostics: [] };
  const rowsOfKind = (kind: string) =>
    new Map<string, StoryBody>(storyResources?.filter((row) => row.kind === kind).map((row) => [row.key, row.body]));
  return {
    book,
    flowPages: pages as FlowPageBody[],
    storyResources,
    variables: rowsOfKind("variable"),
    externals: rowsOfKind("external-value"),
    result,
    questKeys: new Set<string>(),
    // One aggregate budget: adding a family cannot change the containing page's allowance.
    budgets: {
      composition: {
        over: "The Flow Book exceeds",
        nodes: COMPOSITION_GRAPH_LIMITS.totalNodes,
        usages: COMPOSITION_GRAPH_LIMITS.totalReferences,
        spentNodes: 0,
        spentUsages: 0,
      },
    },
    issue: (code, path, message, details) => {
      result.diagnostics.push({ code: `flow-book.${code}`, path, message, details });
    },
  };
}

/** Indexes a node; false, reported, once its budget passes its node limit. */
function indexNode(state: InspectionState, budget: Budget, entry: BookPageEntry, node: FlowPageNode): boolean {
  const { budgets, book, issue } = state;
  state.result.nodeIndex.push({
    nodeId: node.id,
    nodeType: node.nodeType,
    nodeLabel: nodeLabel(node),
    pageId: entry.id,
    pageLabel: entry.label,
    chapterId: entry.chapterId,
    chapterLabel: book.chapters.find((chapter) => chapter.id === entry.chapterId)?.label ?? null,
  });
  if (++budgets[budget].spentNodes <= budgets[budget].nodes) return true;
  issue("graph-limit-exceeded", "nodes", `${budgets[budget].over} the global node limit.`, { budget });
  return false;
}

/** Records a node's variable usages against its budget. */
function recordUsages(state: InspectionState, budget: Budget, usages: FlowVariableUsage[]): void {
  state.result.variableUsages.push(...usages);
  state.budgets[budget].spentUsages += usages.length;
}

/** False, reported, once a budget passes its limit of variable usages. */
function usagesWithinLimit(state: InspectionState, budget: Budget): boolean {
  const { budgets, issue } = state;
  if (budgets[budget].spentUsages <= budgets[budget].usages) return true;
  issue("graph-limit-exceeded", "variables", `${budgets[budget].over} the global limit of Variable usages.`, {
    budget,
  });
  return false;
}

/** Saved Flow Book only: no runtime traversal and no cross-Page edge resolution. */
export function inspectFlowBookGraph(
  book: FlowBookBody,
  pages: readonly BookPageBody[],
  storyResources?: StoryResourceRows,
): FlowBookGraphInspection {
  const state = createInspectionState(book, pages, storyResources);
  if (!inspectBookPages(state)) return state.result;
  addQuestReaderUsages(state);
  reportNodeIdentityAndReferenceIssues(state);
  validateExpandedObjectiveProvenance(state.flowPages, state.issue);
  return state.result;
}

/** False once a global limit stops the inspection early. */
function inspectBookPages(state: InspectionState): boolean {
  for (const entry of state.book.pages) {
    const page = state.flowPages.find((candidate) => candidate.pageId === entry.id);
    if (!page) {
      state.issue("page-missing", `pages.${entry.id}`, "Missing Flow Page.", {
        sourcePageId: entry.id,
      });
      continue;
    }
    for (const invalid of validateCompositionPage(page))
      state.issue(invalid.code, `pages.${entry.id}.${invalid.path}`, invalid.message, { sourcePageId: entry.id });
    for (const node of [...page.nodes].sort(compareNodesByLabel)) {
      if (!inspectNode(state, entry, page, node)) return false;
    }
  }
  return true;
}

function inspectNode(state: InspectionState, entry: BookPageEntry, page: FlowPageBody, node: FlowPageNode): boolean {
  if (!indexNode(state, "composition", entry, node)) return false;
  reportDuplicateQuestKey(state, entry, node);
  const usages = indexedNodeUsages(state, node);
  recordUsages(state, "composition", usages);
  reportSmartObjectiveVariable(state, entry, node);
  reportVariableAccess(state, entry, page, node, usages);
  if (state.storyResources) {
    reportStoryTextBooleans(state, entry, node);
    for (const usage of usages.filter((item) => item.access === "read"))
      reportStoryRead(state, entry, page, node, usage);
  }
  if (!usagesWithinLimit(state, "composition")) return false;
  return collectNodeReferences(state, entry, node);
}

function reportDuplicateQuestKey(state: InspectionState, entry: BookPageEntry, node: FlowPageNode): void {
  if (node.nodeType !== "quest" || typeof node.config.questKey !== "string") return;
  if (state.questKeys.has(node.config.questKey))
    state.issue(
      "quest-key-duplicate",
      `pages.${entry.id}.nodes.${node.id}.config.questKey`,
      "The Quest key must be unique in the Book.",
      { questKey: node.config.questKey },
    );
  state.questKeys.add(node.config.questKey);
}

function indexedNodeUsages(state: InspectionState, node: FlowPageNode): FlowVariableUsage[] {
  const latest = state.result.nodeIndex.at(-1);
  if (!latest) return [];
  return [
    ...new Map(
      [...extractFlowNodeVariableUsages(node), ...scanStoryVariableUsages(node)].map((usage) => [
        `${usage.variableKey}:${usage.access}`,
        usage,
      ]),
    ).values(),
  ].map((usage) => ({ ...latest, ...usage }));
}

function smartObjectiveVariableMessage(
  body: StoryBody | undefined,
  objectiveType: string,
  config: Record<string, unknown>,
): string | undefined {
  if (!body) return "Choose an existing progress Variable.";
  const expectedType = objectiveType === "kill-entity" ? "integer" : "boolean";
  if (body.type !== expectedType || body.scope !== "player")
    return `The Objective needs a ${expectedType} player Variable.`;
  if (objectiveType !== "kill-entity") return undefined;
  const constraints = body.constraints as { min?: number; max?: number } | undefined;
  const counterInvalid =
    body.initialValue !== 0 ||
    constraints?.min !== 0 ||
    typeof constraints.max !== "number" ||
    constraints.max < Number(config.target);
  return counterInvalid
    ? "The counter must start at 0, have a minimum of 0 and a maximum large enough for the target."
    : undefined;
}

function reportSmartObjectiveVariable(state: InspectionState, entry: BookPageEntry, node: FlowPageNode): void {
  const objectiveType = smartObjectiveType(node.nodeType);
  if (!state.storyResources || !objectiveType || objectiveType === "condition") return;
  const field = objectiveType === "kill-entity" ? "progressVariableKey" : "completionVariableKey";
  const key = String(node.config[field] ?? "");
  const body = state.variables.get(key);
  const message = smartObjectiveVariableMessage(body, objectiveType, node.config);
  if (message)
    state.issue(
      body ? "variable-incompatible" : "variable-missing",
      `pages.${entry.id}.nodes.${node.id}.config.${field}`,
      message,
      { variableKey: key, sourcePageId: entry.id, sourceNodeId: node.id },
    );
}

function reportVariableAccess(
  state: InspectionState,
  entry: BookPageEntry,
  page: FlowPageBody,
  node: FlowPageNode,
  usages: readonly FlowVariableUsage[],
): void {
  const access = flowPageNodeSpec(node.nodeType)?.variableAccess;
  if (!state.storyResources || !access) return;
  const path = `pages.${entry.id}.nodes.${node.id}.config`;
  const details = {
    sourcePageId: entry.id,
    sourcePageLabel: entry.label,
    sourceNodeId: node.id,
    sourceNodeLabel: String(node.config.label),
  };
  const connectedGate =
    node.nodeType === "condition.gate" &&
    page.edges.some((edge) => edge.target === node.id && isFlowGateConditionEdge(page, edge));
  if (
    (access === "mutation" && usages.length === 0) ||
    (access === "condition" &&
      (node.config.condition === null || node.config.condition === undefined) &&
      !connectedGate)
  )
    state.issue(
      "variable-missing",
      path,
      node.nodeType === "condition.gate" ? "Configure the If / Else Condition." : "Choose a Variable for the node.",
      details,
    );
  if (access === "condition" && node.config.condition !== null && node.config.condition !== undefined)
    reportConditionReferences(state, node, path, details);
  for (const usage of usages) reportVariableUsage(state, node, usage, path, details);
}

function reportConditionReferences(
  state: InspectionState,
  node: FlowPageNode,
  path: string,
  details: Record<string, unknown>,
): void {
  const { externals, issue, variables } = state;
  try {
    const analysis = analyzeStoryCondition(node.config.condition);
    for (const key of analysis.externalReferences)
      if (!externals.has(key))
        issue("external-missing", path, "The referenced External Value does not exist.", {
          ...details,
          externalKey: key,
        });
    const message = storyConditionTypeIssue(node.config.condition, variables, externals, null);
    if (message) issue("variable-incompatible", path, message, details);
  } catch {
    /* The structural diagnostic is already recorded above. */
  }
}

function variableUsageMessage(
  state: InspectionState,
  node: FlowPageNode,
  usage: FlowVariableUsage,
  body: StoryBody | undefined,
  path: string,
): string | null {
  if (!body) return "The referenced Variable does not exist.";
  if (usage.access !== "read") return mutationDiagnostic(body, node.config, path);
  if (!node.config.condition) return null;
  const { externals, variables } = state;
  return (
    storyConditionTypeIssue(node.config.condition, variables, externals, usage.variableKey) ??
    storyConditionConstraintIssue(node.config.condition, variables, usage.variableKey)
  );
}

function reportVariableUsage(
  state: InspectionState,
  node: FlowPageNode,
  usage: FlowVariableUsage,
  path: string,
  details: Record<string, unknown>,
): void {
  // External reads were checked against their own typed registry above.
  if (usage.access === "read" && state.externals.has(usage.variableKey)) return;
  const body = state.variables.get(usage.variableKey);
  const message = variableUsageMessage(state, node, usage, body, path);
  if (message)
    state.issue(body ? "variable-incompatible" : "variable-missing", path, message, {
      ...details,
      variableKey: usage.variableKey,
      access: usage.access,
    });
}

function reportStoryTextBooleans(state: InspectionState, entry: BookPageEntry, node: FlowPageNode): void {
  const { externals, issue, variables } = state;
  // A sentence never prints a sì/no value: the author branches on it instead (ADR-0137 §4).
  for (const [field, text] of storyTextFieldsOf(node)) {
    for (const found of storyTextIssues(text, [], { variables, externals })) {
      if (found.code === "story-text.boolean-unsupported")
        issue("story-text-boolean", `pages.${entry.id}.nodes.${node.id}.config.${field}`, found.message, {
          sourcePageId: entry.id,
          sourceNodeId: node.id,
          token: found.token,
        });
    }
  }
}

function reportStoryRead(
  state: InspectionState,
  entry: BookPageEntry,
  page: FlowPageBody,
  node: FlowPageNode,
  usage: FlowVariableUsage,
): void {
  // External Value reads are validated against the external registry above;
  // never report them as missing Story Variables.
  if (state.externals.has(usage.variableKey) || usage.variableKey.startsWith("external:")) return;
  const path = `pages.${entry.id}.nodes.${node.id}.config`;
  const body = state.variables.get(usage.variableKey);
  if (!body) {
    state.issue("variable-missing", path, "The referenced Variable does not exist.", {
      sourcePageId: entry.id,
      sourceNodeId: node.id,
      variableKey: usage.variableKey,
      access: usage.access,
    });
    return;
  }
  const expected = flowValueRefExpectedType(node.config, usage.variableKey, "", node.nodeType);
  if (expected && !storyTypeCompatible(body.type, expected)) {
    state.issue("variable-incompatible", path, "The Story reference is not compatible with the Flow field.", {
      sourcePageId: entry.id,
      sourceNodeId: node.id,
      variableKey: usage.variableKey,
      expectedType: expected,
      actualType: body.type,
    });
  }
  if (node.nodeType.startsWith("action.") && body.scope === "player" && !globalPlayerGuaranteed(page, node.id)) {
    state.issue("variable-incompatible", path, "The player Variable needs an event that guarantees a player.", {
      sourcePageId: entry.id,
      sourceNodeId: node.id,
      variableKey: usage.variableKey,
      scope: body.scope,
    });
  }
}

/** False, reported, once the global reference limit is passed. */
function collectNodeReferences(state: InspectionState, entry: BookPageEntry, node: FlowPageNode): boolean {
  const { issue, result } = state;
  for (const input of flowPageNodeSpec(node.nodeType)?.referenceInputs ?? []) {
    const value = node.config[input.configKey];
    const target = typeof value === "string" && value ? value : null;
    const details = {
      sourcePageId: entry.id,
      sourcePageLabel: entry.label,
      sourceNodeId: node.id,
      sourceNodeLabel: String(node.config.label),
      configKey: input.configKey,
    };
    const path = `pages.${entry.id}.nodes.${node.id}.config.${input.configKey}`;
    if (input.required && target === null)
      issue(
        "reference-missing",
        path,
        `In node “${details.sourceNodeLabel}” of Page “${details.sourcePageLabel}” the reference “${input.label}” is missing.`,
        {
          ...details,
          targetNodeId: null,
        },
      );
    if (target === null) continue;
    result.references.push({ ...details, targetNodeId: target });
    if (result.references.length > COMPOSITION_GRAPH_LIMITS.totalReferences) {
      issue("graph-limit-exceeded", "references", "The Flow Book exceeds the global reference limit.", {});
      return false;
    }
  }
  return true;
}

// A Quest is the stable navigation owner of its activation/completion Story
// reads, even though the executable condition is authored by separate
// comparison nodes. Keep the concrete node usages above and add one semantic
// Quest-level reader so the simple editor can open the owning Quest directly.
function addQuestReaderUsages(state: InspectionState): void {
  const { nodeIndex, variableUsages } = state.result;
  for (const page of state.flowPages) {
    for (const quest of page.nodes.filter((node) => node.nodeType === "quest")) {
      const owner = nodeIndex.find((entry) => entry.nodeId === quest.id && entry.pageId === page.pageId);
      if (!owner) continue;
      for (const variableKey of questReaderKeys(state.flowPages, page, quest))
        variableUsages.push({ ...owner, variableKey, access: "read" });
    }
  }
}

function questReaderKeys(flowPages: readonly FlowPageBody[], page: FlowPageBody, quest: FlowPageNode): Set<string> {
  const keys = new Set<string>();
  for (const port of ["activeWhen", "completedWhen"] as const) {
    const localDiagnostics: AuthoringResourceDiagnostic[] = [];
    const condition = flowConditionForPort(flowPages, page.pageId, quest.id, port, true, localDiagnostics);
    if (!condition) continue;
    try {
      const analysis = analyzeStoryCondition(condition);
      for (const key of [...analysis.references, ...analysis.externalReferences]) keys.add(key);
    } catch {
      // The concrete condition node already owns the structural diagnostic.
    }
  }
  return keys;
}

function reportNodeIdentityAndReferenceIssues(state: InspectionState): void {
  const { issue, result } = state;
  const byId = new Map<string, FlowBookNodeIndexEntry[]>();
  for (const node of result.nodeIndex) byId.set(node.nodeId, [...(byId.get(node.nodeId) ?? []), node]);
  for (const [nodeId, entries] of byId)
    if (entries.length > 1)
      issue("node-id-duplicate", "nodes", "The node identity must be unique in the Flow Book.", { nodeId });
  for (const reference of result.references) reportReferenceTarget(issue, byId, reference);
}

function reportReferenceTarget(
  issue: IssueReporter,
  byId: ReadonlyMap<string, FlowBookNodeIndexEntry[]>,
  reference: FlowBookReferenceUsage,
): void {
  const source = byId.get(reference.sourceNodeId)?.[0];
  const input = flowPageNodeSpec(source?.nodeType ?? "")?.referenceInputs?.find(
    (entry) => entry.configKey === reference.configKey,
  );
  const targets = byId.get(reference.targetNodeId) ?? [];
  const [target] = targets;
  const path = `pages.${reference.sourcePageId}.nodes.${reference.sourceNodeId}.config.${reference.configKey}`;
  if (!target)
    issue(
      "reference-missing",
      path,
      `In node “${reference.sourceNodeLabel}” of Page “${reference.sourcePageLabel}” the reference “${reference.configKey}” points to a node that does not exist.`,
      { ...reference },
    );
  else if (targets.length > 1)
    issue(
      "reference-ambiguous",
      path,
      `In node “${reference.sourceNodeLabel}” of Page “${reference.sourcePageLabel}” the reference “${reference.configKey}” points to an ambiguous identity.`,
      { ...reference },
    );
  else if (
    !input?.acceptsNodeTypes.includes(target.nodeType) ||
    (!input.allowSelf && reference.sourceNodeId === reference.targetNodeId)
  )
    issue(
      "reference-kind",
      path,
      `In node “${reference.sourceNodeLabel}” of Page “${reference.sourcePageLabel}” the reference “${reference.configKey}” uses an incompatible node type.`,
      { ...reference },
    );
}

function flowValueRefExpectedType(
  value: unknown,
  variableKey: string,
  path = "",
  nodeType?: string,
): FlowValueType | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const ref = value as Record<string, unknown>;
    if (ref.kind === "story-variable" && ref.variableKey === variableKey)
      return flowActionConfigValueType(path, nodeType);
    for (const [key, child] of Object.entries(ref)) {
      const expected = flowValueRefExpectedType(child, variableKey, path ? `${path}.${key}` : key, nodeType);
      if (expected && expected !== "any") return expected;
    }
  }
  if (typeof value === "string") {
    const token = `{variable:${variableKey}}`;
    // Text interpolation formats every Story scalar; it is not a typed value binding.
    if (value.includes(token)) return null;
  }
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) {
      const expected = flowValueRefExpectedType(child, variableKey, `${path}.${index}`, nodeType);
      if (expected && expected !== "any") return expected;
    }
  }
  return null;
}

function storyTypeCompatible(actual: unknown, expected: FlowValueType): boolean {
  if (expected === "any" || expected === "story-value") return true;
  if (expected === "string") return actual === "string" || actual === "enum";
  if (expected === "integer") return actual === "integer";
  if (expected === "number") return actual === "integer" || actual === "decimal";
  if (["item-key", "block-key", "npc-key", "region-key", "point-key", "variable-key", "entity-type"].includes(expected))
    return actual === "string" || actual === "enum";
  return actual === expected;
}

function validateExpandedObjectiveProvenance(
  pages: readonly FlowPageBody[],
  issue: (code: string, path: string, message: string, details: Record<string, unknown>) => void,
): void {
  const locations = pages.flatMap((page) => page.nodes.map((node) => ({ page, node })));
  for (const { page, node: objective } of locations) {
    const objectiveType = smartObjectiveType(objective.nodeType);
    if (objective.config.tracking !== "external" || !objectiveType) continue;
    const questNodeId = typeof objective.config.questRef === "string" ? objective.config.questRef : "";
    const generated = locations.filter(
      ({ page: owner, node }) =>
        owner.pageId === page.pageId &&
        node.authoringMetadata?.expandedObjective.questNodeId === questNodeId &&
        node.authoringMetadata.expandedObjective.objectiveNodeId === objective.id,
    );
    const generatedEvent = generated.filter(({ node }) => node.nodeType.startsWith("event."));
    const generatedGates = generated.filter(({ node }) => node.nodeType === "condition.gate");
    const generatedActions = generated.filter(({ node }) => node.nodeType === "action.variable-set");
    const fieldPath = `pages.${page.pageId}.nodes.${objective.id}.config.tracking`;
    const [eventEntry] = generatedEvent;
    const [gateEntry] = generatedGates;
    const [actionEntry] = generatedActions;
    if (
      objectiveType === "condition" ||
      generatedEvent.length !== 1 ||
      generatedGates.length !== 1 ||
      generatedActions.length !== 1 ||
      !eventEntry ||
      !gateEntry ||
      !actionEntry
    ) {
      issue(
        "external-objective-provenance-missing",
        fieldPath,
        "The external Objective must keep the provenance of the generated Event → Gate → Action sequence.",
        {
          pageId: page.pageId,
          objectiveNodeId: objective.id,
          questNodeId,
          generatedNodeIds: generated.map(({ node }) => node.id),
        },
      );
      continue;
    }
    const expected = expandedObjectiveWriter(objectiveType, objective.config);
    const event = eventEntry.node;
    const gate = gateEntry.node;
    const action = actionEntry.node;
    const chain =
      page.edges.some(
        (edge) =>
          edge.source === event.id && edge.sourcePort === "out" && edge.target === gate.id && edge.targetPort === "in",
      ) &&
      page.edges.some(
        (edge) =>
          edge.source === gate.id && edge.sourcePort === "out" && edge.target === action.id && edge.targetPort === "in",
      );
    if (
      !expected ||
      !chain ||
      event.nodeType !== expected.eventNodeType ||
      !sameConfigExceptLabel(event.config, expected.eventConfig) ||
      action.config.variableKey !== expected.variableKey ||
      action.config.operation !== expected.operation ||
      action.config.value !== expected.value ||
      action.config.label === undefined
    ) {
      issue(
        "external-objective-provenance-invalid",
        fieldPath,
        "The sequence generated for the external Objective does not match its configured expansion.",
        {
          pageId: page.pageId,
          objectiveNodeId: objective.id,
          questNodeId,
          eventNodeId: event.id,
          gateNodeId: gate.id,
          actionNodeId: action.id,
        },
      );
    }
  }
}

function expandedObjectiveWriter(
  type: string,
  config: Record<string, unknown>,
):
  | {
      eventNodeType: string;
      eventConfig: Record<string, unknown>;
      variableKey: string;
      operation: string;
      value: boolean | number;
    }
  | undefined {
  const variableKey = type === "kill-entity" ? config.progressVariableKey : config.completionVariableKey;
  if (typeof variableKey !== "string" || variableKey.length === 0) return;
  if (type === "kill-entity" && typeof config.entityType === "string")
    return {
      eventNodeType: "event.entity-kill",
      eventConfig: { eventType: "entity.kill", entityType: config.entityType },
      variableKey,
      operation: "add",
      value: 1,
    };
  if (type === "interact-npc" && typeof config.npcKey === "string")
    return {
      eventNodeType: "event.npc-interaction",
      eventConfig: { eventType: "npc.interaction", npcKey: config.npcKey },
      variableKey,
      operation: "set",
      value: true,
    };
  if (
    type === "reach-location" &&
    config.target &&
    typeof config.target === "object" &&
    (config.target as Record<string, unknown>).kind === "region" &&
    typeof (config.target as Record<string, unknown>).key === "string"
  )
    return {
      eventNodeType: "event.region-enter",
      eventConfig: { eventType: "region.enter", regionKey: (config.target as Record<string, string>).key },
      variableKey,
      operation: "set",
      value: true,
    };
  return undefined;
}

function sameConfigExceptLabel(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const withoutLabel = (config: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(config)
        .filter(([key]) => key !== "label")
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  return JSON.stringify(withoutLabel(left)) === JSON.stringify(withoutLabel(right));
}

/**
 * A lossless, provider-neutral runtime projection of an Event rooted graph.
 * Page and Chapter navigation are authoring concerns; runtime only needs the
 * root, typed nodes, and the source/target ports on each local edge.
 */
export interface CompiledGlobalGameplayFlowNode {
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  pageId: string;
  pageLabel: string;
  /** Compiled Story predicates keyed by the target condition input port. */
  conditions?: Record<string, StoryCondition>;
}

export interface CompiledGlobalGameplayFlowEdge extends FlowPageEdge {
  sourcePageId: string;
  targetPageId: string;
}

export interface CompiledGlobalGameplayEntryGraph {
  id: string;
  eventType: GlobalGameplayEventType | "extension.event";
  rootNodeId: string;
  rootPageId: string;
  nodes: CompiledGlobalGameplayFlowNode[];
  edges: CompiledGlobalGameplayFlowEdge[];
  requiredCapabilities: string[];
}

export interface GlobalGameplayFlowCompilation {
  executable: boolean;
  graphs: CompiledGlobalGameplayEntryGraph[];
  requiredCapabilities: string[];
  diagnostics: AuthoringResourceDiagnostic[];
}

/**
 * Compile all valid global Event roots in a Flow Book. This is intentionally
 * a preparation seam: it does not execute actions or resolve provider objects.
 * Invalid pages remain capturable for authoring, while invalid Event roots are
 * reported as deployment diagnostics and omitted from the executable catalog.
 */
export function compileGlobalGameplayFlowBook(
  book: FlowBookBody,
  pages: readonly FlowPageBody[],
  options: { inspection?: FlowBookGraphInspection } = {},
): GlobalGameplayFlowCompilation {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const inspection = options.inspection;
  const byPageId = new Map(pages.map((page) => [page.pageId, page]));
  const bookPages = book.pages
    .map((entry) => ({ entry, page: byPageId.get(entry.id) }))
    .filter((value): value is { entry: BookPageEntry; page: FlowPageBody } => !!value.page);
  const compilation: GlobalCompilationState = {
    pages,
    diagnostics,
    graphs: [],
    writers: [],
    externalObjectives: [],
    capabilities: new Set<string>(),
    issue: (code, path, message, details) => {
      diagnostics.push({ code: `flow-book.${code}`, path, message, details });
    },
  };
  for (const { entry, page } of bookPages) compileBookPage(compilation, entry, page);
  const { graphs, writers, externalObjectives, capabilities, issue } = compilation;
  reportVariableCausationCycles(writers, issue);
  reportWriterOverlaps(writers, issue);
  reportMissingExternalObjectiveWriters(externalObjectives, writers, issue);

  // Inspection diagnostics are owned by the full graph validator. The optional
  // inspection argument lets capture reuse that single pass and keeps this
  // compiler focused on executable preparation diagnostics.
  if (!inspection) {
    for (const invalid of inspectFlowBookGraph(book, pages).diagnostics) diagnostics.push(invalid);
  }
  graphs.sort((a, b) => a.id.localeCompare(b.id));
  const inspectionInvalid = (inspection?.diagnostics.length ?? 0) > 0;
  return {
    executable:
      graphs.length > 0 &&
      !diagnostics.some((diagnostic) => EXECUTION_BLOCKING_DIAGNOSTIC_CODES.has(diagnostic.code)) &&
      !inspectionInvalid,
    graphs,
    requiredCapabilities: [...capabilities].sort((a, b) => a.localeCompare(b)),
    diagnostics,
  };
}

type GlobalFlowEventType = GlobalGameplayEventType | "extension.event";

const EXECUTION_BLOCKING_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  "extension.scope",
  "flow-book.global-node-unsupported",
  "flow-book.event-config-invalid",
  "flow-book.global-condition-invalid",
  "flow-book.external-value-hot-path",
  "flow-book.global-writer-overlap",
  "flow-book.global-variable-causation-cycle",
  "flow-book.external-objective-writer-missing",
]);

interface GlobalFlowWriter {
  graphId: string;
  eventType: GlobalFlowEventType;
  extensionEntryId?: string;
  variableKey: string;
  config: Record<string, unknown>;
  pageId: string;
  nodeId: string;
}

interface ExternalObjectiveWriter {
  eventType: GlobalGameplayEventType;
  variableKey: string;
  config: Record<string, unknown>;
  pageId: string;
  nodeId: string;
}

interface GlobalCompilationState {
  readonly pages: readonly FlowPageBody[];
  readonly diagnostics: AuthoringResourceDiagnostic[];
  readonly graphs: CompiledGlobalGameplayEntryGraph[];
  readonly writers: GlobalFlowWriter[];
  readonly externalObjectives: ExternalObjectiveWriter[];
  readonly capabilities: Set<string>;
  readonly issue: IssueReporter;
}

function resolvePageEdges(page: FlowPageBody, nodeById: ReadonlyMap<string, FlowPageNode>) {
  return page.edges.flatMap((edge) => {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    if (!source || !target) return [];
    const sourceSpec = flowPageNodeSpecFor(source);
    const targetSpec = flowPageNodeSpecFor(target);
    const sourcePort = sourceSpec?.ports.find((port) => port.id === edge.sourcePort);
    const targetPort = targetSpec?.ports.find((port) => port.id === edge.targetPort);
    if (!sourcePort || !targetPort) return [];
    return [
      {
        ...edge,
        sourceNode: source,
        targetNode: target,
        sourcePortSpec: sourcePort,
        targetPortSpec: targetPort,
      },
    ];
  });
}

type ResolvedPageEdge = ReturnType<typeof resolvePageEdges>[number];
type ExtensionEventTrigger = NonNullable<ReturnType<typeof extensionEntryNodeConfig>>;

function compileBookPage(state: GlobalCompilationState, entry: BookPageEntry, page: FlowPageBody): void {
  const nodeById = new Map(page.nodes.map((node) => [node.id, node]));
  registerSmartObjectiveWriters(state, page);
  const edges = resolvePageEdges(page, nodeById);
  for (const root of page.nodes) compileEventRoot(state, entry, page, nodeById, edges, root);
}

// Obiettivi compatti mantengono writer built-in salvo espansione esplicita.
// Include them in the ownership plan so a newly authored generic graph
// cannot silently mutate the same Variable for the same occurrence.
function registerSmartObjectiveWriters(state: GlobalCompilationState, page: FlowPageBody): void {
  for (const node of page.nodes) {
    const type = smartObjectiveType(node.nodeType);
    if (!type) continue;
    const writer = smartObjectiveWriter(type, node.config);
    if (!writer) continue;
    if (node.config.tracking === "external") {
      state.externalObjectives.push({ ...writer, pageId: page.pageId, nodeId: node.id });
    } else {
      state.writers.push({
        graphId: `smart-objective:${page.pageId}:${node.id}`,
        ...writer,
        pageId: page.pageId,
        nodeId: node.id,
      });
    }
  }
}

function eventRootTrigger(root: FlowPageNode) {
  const descriptor = globalGameplayEventDescriptor(root.nodeType);
  const snapshot = root.nodeType === EXTENSION_ENTRY_NODE_TYPE ? extensionEntryNodeConfig(root.config) : undefined;
  const extensionTrigger = snapshot && extensionEntryNodeRole(snapshot.ports) === "event" ? snapshot : undefined;
  const eventType: GlobalFlowEventType | undefined =
    descriptor?.eventType ?? (extensionTrigger ? "extension.event" : undefined);
  return { descriptor, extensionTrigger, eventType };
}

function followsExecutionPort(edge: ResolvedPageEdge, nodeId: string): boolean {
  return edge.source === nodeId && edge.sourcePortSpec.kind === "execution" && edge.targetPortSpec.kind === "execution";
}

function suppliesIncludedInput(
  edge: ResolvedPageEdge,
  included: ReadonlySet<string>,
  nodeById: ReadonlyMap<string, FlowPageNode>,
): boolean {
  return (
    (included.has(edge.target) &&
      edge.sourcePortSpec.kind !== "execution" &&
      edge.targetPortSpec.kind !== "execution") ||
    (included.has(edge.target) &&
      nodeById.get(edge.target)?.nodeType === "condition.gate" &&
      edge.targetPort === "in" &&
      edge.sourcePortSpec.kind === "condition")
  );
}

// Execution follows only execution ports. Data and condition edges are
// dependencies of an executable node and are pulled into the graph, but
// never become branches themselves.
function collectIncludedNodeIds(
  rootId: string,
  edges: readonly ResolvedPageEdge[],
  nodeById: ReadonlyMap<string, FlowPageNode>,
): Set<string> {
  const included = new Set<string>([rootId]);
  const queue = [rootId];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const nodeId = queue.at(cursor);
    if (nodeId === undefined) continue;
    for (const edge of edges) {
      const followsExecution = followsExecutionPort(edge, nodeId);
      if (!followsExecution && !suppliesIncludedInput(edge, included, nodeById)) continue;
      const next = followsExecution ? edge.target : edge.source;
      if (included.has(next)) continue;
      included.add(next);
      queue.push(next);
    }
  }
  return included;
}

// Condition/data producers are compiled into gate predicates. They are
// dependencies of the executable graph, not runtime nodes. Keeping them
// published makes the Paper materializer reject valid generic Objective
// and condition dependencies as unsupported nodes.
function isRuntimeGraphNode(node: FlowPageNode): boolean {
  return (
    !!globalGameplayEventDescriptor(node.nodeType) ||
    node.nodeType === EXTENSION_ENTRY_NODE_TYPE ||
    node.nodeType === "condition.gate" ||
    (node.nodeType.startsWith("action.") && !isQuestRewardNode(node.nodeType))
  );
}

function isRuntimeGraphEdge(edge: ResolvedPageEdge): boolean {
  if (edge.sourcePortSpec.kind === "execution") return edge.targetPortSpec.kind === "execution";
  return (
    edge.sourceNode.nodeType === EXTENSION_ENTRY_NODE_TYPE &&
    (edge.targetNode.nodeType === EXTENSION_ENTRY_NODE_TYPE ||
      (edge.targetNode.nodeType === "condition.gate" && edge.sourcePortSpec.kind === "condition"))
  );
}

interface EventRootScope {
  readonly state: GlobalCompilationState;
  readonly entry: BookPageEntry;
  readonly page: FlowPageBody;
  readonly root: FlowPageNode;
  readonly eventType: GlobalFlowEventType;
  readonly extensionTrigger: ExtensionEventTrigger | undefined;
  readonly runtimeEdges: readonly ResolvedPageEdge[];
  readonly graphCapabilities: Set<string>;
  readonly compiledConditions: Map<string, Record<string, StoryCondition>>;
}

function compileEventRoot(
  state: GlobalCompilationState,
  entry: BookPageEntry,
  page: FlowPageBody,
  nodeById: ReadonlyMap<string, FlowPageNode>,
  edges: readonly ResolvedPageEdge[],
  root: FlowPageNode,
): void {
  const { descriptor, extensionTrigger, eventType } = eventRootTrigger(root);
  if (!eventType) return;
  const configIssues = descriptor ? globalGameplayEventConfigIssues(root.nodeType, root.config) : [];
  for (const invalid of configIssues)
    state.issue(
      "event-config-invalid",
      `pages.${page.pageId}.nodes.${root.id}.config.${invalid.path}`,
      invalid.message,
      {
        pageId: page.pageId,
        nodeId: root.id,
        eventType,
        reason: invalid.code,
      },
    );
  if (configIssues.length > 0) return;

  const included = collectIncludedNodeIds(root.id, edges, nodeById);
  const selectedNodes = [...included]
    .map((id) => nodeById.get(id))
    .filter((node): node is FlowPageNode => !!node)
    .sort((a, b) => a.id.localeCompare(b.id));
  const selectedEdges = edges
    .filter((edge) => included.has(edge.source) && included.has(edge.target))
    .sort((a, b) => a.id.localeCompare(b.id));
  const runtimeNodes = selectedNodes.filter(isRuntimeGraphNode);
  const runtimeNodeIds = new Set(runtimeNodes.map((node) => node.id));
  const runtimeEdges = selectedEdges.filter(
    (edge) => runtimeNodeIds.has(edge.source) && runtimeNodeIds.has(edge.target) && isRuntimeGraphEdge(edge),
  );
  const scope: EventRootScope = {
    state,
    entry,
    page,
    root,
    eventType,
    extensionTrigger,
    runtimeEdges,
    graphCapabilities: new Set<string>([
      GLOBAL_GAMEPLAY_RUNTIME_CAPABILITY,
      ...(descriptor?.requiredCapabilities ?? []),
    ]),
    compiledConditions: new Map<string, Record<string, StoryCondition>>(),
  };
  for (const node of selectedNodes) validateSelectedNode(scope, node);
  const graph = buildEntryGraph(scope, runtimeNodes);
  state.graphs.push(graph);
  registerGraphWriters(scope, graph, runtimeNodes);
  for (const capability of graph.requiredCapabilities) state.capabilities.add(capability);
}

function buildEntryGraph(
  scope: EventRootScope,
  runtimeNodes: readonly FlowPageNode[],
): CompiledGlobalGameplayEntryGraph {
  const { page, root, entry, compiledConditions } = scope;
  return {
    id: `global-flow:${page.pageId}:${root.id}`,
    eventType: scope.eventType,
    rootNodeId: root.id,
    rootPageId: page.pageId,
    nodes: runtimeNodes.map((node) => ({
      id: node.id,
      nodeType: node.nodeType,
      config: runtimeGlobalFlowConfig(node),
      pageId: page.pageId,
      pageLabel: entry.label,
      ...(compiledConditions.has(node.id) ? { conditions: compiledConditions.get(node.id) } : {}),
    })),
    edges: scope.runtimeEdges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      sourcePort: edge.sourcePort,
      target: edge.target,
      targetPort: edge.targetPort,
      sourcePageId: page.pageId,
      targetPageId: page.pageId,
      ...(edge.waitSeconds ? { waitSeconds: edge.waitSeconds } : {}),
    })),
    requiredCapabilities: [...scope.graphCapabilities].sort((a, b) => a.localeCompare(b)),
  };
}

function registerGraphWriters(
  scope: EventRootScope,
  graph: CompiledGlobalGameplayEntryGraph,
  runtimeNodes: readonly FlowPageNode[],
): void {
  const { extensionTrigger, page, root, state } = scope;
  for (const node of runtimeNodes) {
    if (flowPageNodeSpec(node.nodeType)?.variableAccess !== "mutation" || typeof node.config.variableKey !== "string")
      continue;
    state.writers.push({
      graphId: graph.id,
      eventType: scope.eventType,
      ...(extensionTrigger && { extensionEntryId: extensionTrigger.entryId }),
      variableKey: node.config.variableKey,
      config: root.config,
      pageId: page.pageId,
      nodeId: node.id,
    });
  }
}

function validateSelectedNode(scope: EventRootScope, node: FlowPageNode): void {
  reportExtensionPlayerScope(scope, node);
  reportExtensionEntryInputs(scope, node);
  reportIncompleteActionText(scope, node);
  reportExternalValueHotPath(scope, node);
  for (const capability of flowPageNodeSpecFor(node)?.requiredCapabilities ?? [])
    scope.graphCapabilities.add(capability);
  if (isQuestRewardNode(node.nodeType))
    scope.state.issue(
      "global-node-unsupported",
      `pages.${scope.page.pageId}.nodes.${node.id}.nodeType`,
      "Quest Rewards can only be connected to the Quest completion.",
      { pageId: scope.page.pageId, nodeId: node.id, nodeType: node.nodeType },
    );
  if (node.nodeType === "condition.gate") compileGateCondition(scope, node);
}

function reportExtensionPlayerScope(scope: EventRootScope, node: FlowPageNode): void {
  const { entry, extensionTrigger, page, root, state } = scope;
  if (!extensionTrigger || triggerPlayerAttribution(root) === "required" || !gameplayStepRequiresPlayer(node)) return;
  const label = String(node.config.label ?? node.nodeType);
  state.diagnostics.push({
    code: "extension.scope",
    path: `pages.${page.pageId}.nodes.${node.id}`,
    message: `Start ${label} from an event that always has a player.`,
    details: {
      sourcePageId: page.pageId,
      sourcePageLabel: entry.label,
      sourceNodeId: node.id,
      sourceNodeLabel: label,
    },
  });
}

function reportExtensionEntryInputs(scope: EventRootScope, node: FlowPageNode): void {
  if (
    !scope.extensionTrigger ||
    node.nodeType !== EXTENSION_ENTRY_NODE_TYPE ||
    !Object.keys(extensionEntryNodeConfig(node.config)?.inputs ?? {}).length
  )
    return;
  scope.state.issue(
    "event-config-invalid",
    `pages.${scope.page.pageId}.nodes.${node.id}.config.inputs`,
    "Connect an output or set a typed value when the Flow starts from an extension event.",
    { pageId: scope.page.pageId, nodeId: node.id, eventType: scope.eventType },
  );
}

function actionTextKey(nodeType: string): "command" | "title" | "message" | undefined {
  if (nodeType === "action.command") return "command";
  if (nodeType === "action.player-title") return "title";
  if (nodeType === "action.message" || nodeType === "action.player-actionbar") return "message";
  return undefined;
}

function reportIncompleteActionText(scope: EventRootScope, node: FlowPageNode): void {
  const textKey = actionTextKey(node.nodeType);
  if (!textKey || (typeof node.config[textKey] === "string" && node.config[textKey].trim())) return;
  scope.state.issue(
    "global-action-incomplete",
    `pages.${scope.page.pageId}.nodes.${node.id}.config.${textKey}`,
    "Complete the action text before publishing.",
    { pageId: scope.page.pageId, nodeId: node.id },
  );
}

function reportExternalValueHotPath(scope: EventRootScope, node: FlowPageNode): void {
  const { eventType, page, state } = scope;
  const report = (configKey: string) =>
    state.issue(
      "external-value-hot-path",
      `pages.${page.pageId}.nodes.${node.id}.config.${configKey}`,
      "External Variables can only be read in Flows started by an NPC interaction.",
      { pageId: page.pageId, nodeId: node.id, eventType },
    );
  if (
    isStrictStoryCondition(node.config.condition) &&
    analyzeStoryCondition(node.config.condition).externalReferences.size > 0 &&
    eventType !== "npc.interaction"
  )
    report("condition");
  for (const field of flowActionTextFields(node.nodeType)) {
    if (eventType !== "npc.interaction" && storyTextKeys(node.config[field]).externalKeys.length > 0) report(field);
  }
}

function compileGateCondition(scope: EventRootScope, node: FlowPageNode): void {
  const { compiledConditions, page, runtimeEdges, state } = scope;
  const path = `pages.${page.pageId}.nodes.${node.id}.config.condition`;
  const suppliers = runtimeEdges.filter((edge) => edge.target === node.id && edge.sourcePortSpec.kind === "condition");
  if (suppliers.length === 1) return;
  if (suppliers.length > 1) {
    state.issue("global-condition-invalid", path, "Connect exactly one extension condition.", {
      pageId: page.pageId,
      nodeId: node.id,
    });
    return;
  }
  const condition = flowGateCondition(state.pages, page.pageId, node, state.diagnostics);
  if (condition) {
    compiledConditions.set(node.id, { condition });
  } else {
    state.issue("global-condition-invalid", path, "Complete the If / Else condition.", {
      pageId: page.pageId,
      nodeId: node.id,
    });
  }
}

// Local execution DAGs may still form a causal cycle through committed Variable events.
function reportVariableCausationCycles(writers: readonly GlobalFlowWriter[], issue: IssueReporter): void {
  const variableWriters = writers.filter((writer) => writer.eventType === "story.variable-changed");
  for (const writer of variableWriters) {
    if (variableWritersReach(variableWriters, writer.graphId, writer.graphId, new Set()))
      issue(
        "global-variable-causation-cycle",
        `pages.${writer.pageId}.nodes.${writer.nodeId}.config.variableKey`,
        "The writes cyclically re-trigger Variable change events.",
        { graphId: writer.graphId, variableKey: writer.variableKey },
      );
  }
}

function variableWritersReach(
  variableWriters: readonly GlobalFlowWriter[],
  from: string,
  target: string,
  visited: Set<string>,
): boolean {
  if (visited.has(from)) return false;
  visited.add(from);
  return variableWriters
    .filter((writer) => writer.graphId === from)
    .some((writer) =>
      variableWriters.some(
        (subscriber) =>
          (subscriber.config.variableKey === null ||
            subscriber.config.variableKey === undefined ||
            subscriber.config.variableKey === writer.variableKey) &&
          (subscriber.graphId === target || variableWritersReach(variableWriters, subscriber.graphId, target, visited)),
      ),
    );
}

// Two subscriptions for the same event family may be intentional, but two
// writers for one Variable are unsafe unless their filters are provably
// disjoint. Distinct entity/item keys can still share a counter deliberately.
function reportWriterOverlaps(writers: readonly GlobalFlowWriter[], issue: IssueReporter): void {
  for (let index = 0; index < writers.length; index++) {
    const left = writers[index];
    if (!left) continue;
    for (const right of writers.slice(index + 1)) {
      if (!writersOverlap(left, right)) continue;
      issue(
        "global-writer-overlap",
        `pages.${right.pageId}.nodes.${right.nodeId}.config.variableKey`,
        "Several global graphs can write the same Variable for a single event.",
        {
          eventType: right.eventType,
          variableKey: right.variableKey,
          graphId: right.graphId,
          conflictsWith: left.graphId,
        },
      );
    }
  }
}

function writersOverlap(left: GlobalFlowWriter, right: GlobalFlowWriter): boolean {
  // The compact Quest runtime already groups these by Variable and occurrence (ADR-0082).
  if (left.graphId.startsWith("smart-objective:") && right.graphId.startsWith("smart-objective:")) return false;
  // Writers in one executable graph are already ordered and may be
  // intentionally branch-exclusive (for example If/Else true/false
  // writes). Overlap diagnostics protect independent subscriptions only.
  if (left.graphId === right.graphId || left.eventType !== right.eventType || left.variableKey !== right.variableKey)
    return false;
  return left.eventType === "extension.event"
    ? left.extensionEntryId === right.extensionEntryId
    : eventFiltersMayOverlap(left.eventType, left.config, right.config);
}

// The external marker is only valid when the corresponding generated Global
// Flow writer is present exactly once. This prevents a hand-authored marker
// from silently disabling the compact Quest subscription.
function reportMissingExternalObjectiveWriters(
  externalObjectives: readonly ExternalObjectiveWriter[],
  writers: readonly GlobalFlowWriter[],
  issue: IssueReporter,
): void {
  for (const objective of externalObjectives) {
    const matches = writers.filter(
      (writer) =>
        writer.eventType === objective.eventType &&
        writer.variableKey === objective.variableKey &&
        eventFilterConfigMatches(objective.eventType, objective.config, writer.config),
    );
    if (matches.length === 1) continue;
    issue(
      "external-objective-writer-missing",
      `pages.${objective.pageId}.nodes.${objective.nodeId}.config.tracking`,
      "The expanded Objective must have exactly one matching Global Flow writer.",
      {
        pageId: objective.pageId,
        nodeId: objective.nodeId,
        eventType: objective.eventType,
        variableKey: objective.variableKey,
        writers: matches.length,
      },
    );
  }
}

function gameplayStepRequiresPlayer(node: FlowPageNode): boolean {
  if (node.nodeType === "action.command") return node.config.executeAs === "player";
  return (
    node.nodeType.startsWith("action.player-") ||
    [
      "action.message",
      "action.conversation",
      "action.damage",
      "action.heal",
      "action.knockback",
      "action.velocity",
      "action.projectile",
    ].includes(node.nodeType)
  );
}

function runtimeGlobalFlowConfig(node: FlowPageNode): Record<string, unknown> {
  if (node.nodeType !== "action.player-give-item" && node.nodeType !== "action.player-give-experience") {
    return node.config;
  }
  const rewardPolicy = canonicalRewardPolicy(node.config.rewardPolicy);
  return rewardPolicy ? { ...node.config, rewardPolicy } : node.config;
}

function eventFilterConfigMatches(
  eventType: GlobalGameplayEventType,
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): boolean {
  const descriptor = globalGameplayEventDescriptorForType(eventType);
  if (!descriptor) return false;
  return descriptor.filters.every(
    (filter) => JSON.stringify(expected[filter.configKey] ?? null) === JSON.stringify(actual[filter.configKey] ?? null),
  );
}

function eventFiltersMayOverlap(
  eventType: GlobalGameplayEventType,
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean {
  const descriptor = globalGameplayEventDescriptorForType(eventType);
  if (!descriptor) return false;
  for (const filter of descriptor.filters) {
    const a = left[filter.configKey];
    const b = right[filter.configKey];
    if (a === undefined || a === null || b === undefined || b === null) continue;
    if (filter.configKey !== "amount") {
      if (a !== b) return false;
      continue;
    }
    const range = (value: unknown): { min: number; max: number } | undefined => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const candidate = value as { operator?: string; value?: unknown };
      if (typeof candidate.value !== "number") return;
      if (candidate.operator === "eq") return { min: candidate.value, max: candidate.value };
      if (candidate.operator === "gte") return { min: candidate.value, max: 64 };
      if (candidate.operator === "lte") return { min: 1, max: candidate.value };
      return undefined;
    };
    const first = range(a);
    const second = range(b);
    if (first && second && (first.max < second.min || second.max < first.min)) return false;
  }
  return true;
}

function smartObjectiveWriter(
  type: Exclude<ReturnType<typeof smartObjectiveType>, undefined>,
  config: Record<string, unknown>,
): { eventType: GlobalGameplayEventType; variableKey: string; config: Record<string, unknown> } | undefined {
  if (type === "kill-entity" && typeof config.progressVariableKey === "string") {
    return {
      eventType: "entity.kill",
      variableKey: config.progressVariableKey,
      config: { entityType: config.entityType },
    };
  }
  if (type === "interact-npc" && typeof config.completionVariableKey === "string") {
    return {
      eventType: "npc.interaction",
      variableKey: config.completionVariableKey,
      config: { npcKey: config.npcKey },
    };
  }
  if (
    type === "reach-location" &&
    typeof config.completionVariableKey === "string" &&
    config.target &&
    typeof config.target === "object" &&
    (config.target as Record<string, unknown>).kind === "region"
  ) {
    return {
      eventType: "region.enter",
      variableKey: config.completionVariableKey,
      config: { regionKey: (config.target as Record<string, unknown>).key },
    };
  }
  return undefined;
}

function globalPlayerGuaranteed(page: FlowPageBody, nodeId: string): boolean {
  const byId = new Map(page.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, string[]>();
  for (const edge of page.edges) {
    if (!isFlowPageExecutionEdge(edge, byId.get(edge.source), byId.get(edge.target))) continue;
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  }
  const paths: boolean[] = [];
  const visit = (id: string, guaranteed: boolean, seen: Set<string>): void => {
    if (seen.has(id)) return;
    const nextSeen = new Set(seen).add(id);
    if (page.nodes.find((node) => node.id === id)?.nodeType === "quest") {
      paths.push(guaranteed);
      return;
    }
    const node = page.nodes.find((candidate) => candidate.id === id);
    const type = node?.nodeType ?? "";
    if (
      [...NPC_PAGE_TRIGGERS, ...REGION_PAGE_TRIGGERS, ...POINT_PAGE_TRIGGERS, ...SPAWN_PAGE_TRIGGERS].some(
        (trigger) => trigger.spec.type === type,
      )
    ) {
      paths.push(guaranteed);
      return;
    }
    const attribution = node && triggerPlayerAttribution(node);
    if (attribution) {
      paths.push(guaranteed && attribution === "required");
      return;
    }
    const parents = incoming.get(id) ?? [];
    if (!parents.length) paths.push(false);
    for (const parent of parents) visit(parent, guaranteed, nextSeen);
  };
  for (const parent of incoming.get(nodeId) ?? []) visit(parent, true, new Set());
  return paths.length > 0 && paths.every(Boolean);
}

function mutationDiagnostic(
  body: Record<string, unknown>,
  config: Record<string, unknown>,
  path: string,
): string | null {
  const ref = config.value;
  if (isFlowValueRef(ref) && ref.kind !== "literal") {
    // Bound values are checked against their producer by qualified graph compilation.
    return config.operation === "add" && !["integer", "decimal"].includes(String(body.type))
      ? "Add needs a numeric Variable."
      : null;
  }
  const value = isFlowValueRef(ref) && ref.kind === "literal" ? ref.value : ref;
  return (
    storyMutationValueDiagnostic(body, { ...config, value }, path, "flow-book.variable-incompatible")?.message ??
    storyValueConstraintIssue(body, value, String(config.operation))
  );
}

/** The player-facing text fields of one node that accept Story tokens (ADR-0137 §2). */
function storyTextFieldsOf(node: FlowPageNode): Array<[string, string]> {
  const fields =
    node.nodeType === "quest"
      ? ["title", "completionDisplay"]
      : isQuestObjectiveNode(node.nodeType)
        ? ["display"]
        : flowActionTextFields(node.nodeType);
  return fields.flatMap((field) =>
    typeof node.config[field] === "string" ? [[field, node.config[field]] as [string, string]] : [],
  );
}
