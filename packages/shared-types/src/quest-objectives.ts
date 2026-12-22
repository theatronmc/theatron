import {
  compileStoryTextTemplate,
  STORY_TEXT_CONTEXT,
  storyTextKeys,
  storyTextReadsStory,
  storyTextTokens,
  type StoryTextTemplate,
} from "./story-text";
import { sha256 } from "@noble/hashes/sha2";
import type { FlowPageNodeSpec } from "./flow";
import type { CreateCompositionComponentInput } from "./authoring";
import type { StoryCondition, StoryOperand } from "./story";
import {
  FLOW_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY,
  QUEST_OBJECTIVE_PROGRESS_RUNTIME_CAPABILITY,
  QUEST_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY,
  QUEST_STORY_TEXT_RUNTIME_CAPABILITY,
} from "./flow-capabilities";
import { compareCodeUnits } from "./code-unit-order";

export const SMART_OBJECTIVE_TYPES = ["condition", "kill-entity", "interact-npc", "reach-location"] as const;
export type SmartObjectiveType = (typeof SMART_OBJECTIVE_TYPES)[number];
export const GENERIC_OBJECTIVE_NODE_TYPE = "objective.generic" as const;
export interface FlowQuestObjective extends Record<string, unknown> {
  key: string;
  publicAlias: string;
  type: SmartObjectiveType;
  name: string;
  display?: string;
  visibleWhen?: StoryCondition;
  completedWhen?: StoryCondition;
  entityType?: string;
  target?: number | { kind: "region" | "poi"; key: string };
  progressVariableKey?: string;
  completionVariableKey?: string;
  /** Set by one-way expansion when a generated Global Flow owns the writes. */
  tracking?: "external";
  /** Compiled from a generic Objective's `progressRef` (ADR-0135); presentation only. */
  progress?: QuestObjectiveProgress;
}
export interface QuestObjectiveProgress {
  current: Extract<StoryOperand, { kind: "variable" | "external" }>;
  target: StoryOperand;
}
/** A numeric Objective target: a Kill Objective's count and a generic Objective's literal progress target. */
export const QUEST_OBJECTIVE_TARGET_LIMITS = { min: 1, max: 1_000_000 } as const;
export function isQuestObjectiveTarget(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= QUEST_OBJECTIVE_TARGET_LIMITS.min &&
    value <= QUEST_OBJECTIVE_TARGET_LIMITS.max
  );
}
/** Module capabilities a compiled Quest body needs beyond the Quest kind's own. */
export function questBodyRequiredCapabilities(body: {
  objectiveMode?: unknown;
  objectives?: readonly unknown[];
}): string[] {
  const objectives = (body.objectives ?? []) as Array<Partial<FlowQuestObjective> | null>;
  return [
    ...(body.objectiveMode === "sequential"
      ? [QUEST_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY, FLOW_OBJECTIVE_SEQUENCE_RUNTIME_CAPABILITY]
      : []),
    ...(objectives.some((objective) => objective?.progress !== undefined)
      ? [QUEST_OBJECTIVE_PROGRESS_RUNTIME_CAPABILITY]
      : []),
    ...(questStoryTexts(body).some(
      ({ text }) => storyTextKeys(text).variableKeys.length + storyTextKeys(text).externalKeys.length > 0,
    )
      ? [QUEST_STORY_TEXT_RUNTIME_CAPABILITY]
      : []),
  ];
}
/** A Quest's player-facing texts: title, completion text and each Objective line (ADR-0137 §2). */
function questStoryTexts(body: {
  title?: unknown;
  completionDisplay?: unknown;
  objectives?: readonly unknown[];
}): Array<{ text: string; surface: "quest-title" | "quest-display"; set(template: StoryTextTemplate): void }> {
  const texts: Array<{
    text: string;
    surface: "quest-title" | "quest-display";
    set(template: StoryTextTemplate): void;
  }> = [];
  const record = body as Record<string, unknown>;
  for (const [field, target] of [
    ["title", "titleTemplate"],
    ["completionDisplay", "completionDisplayTemplate"],
  ] as const) {
    if (typeof record[field] === "string")
      texts.push({
        text: record[field],
        surface: "quest-title",
        set: (template) => {
          record[target] = template;
        },
      });
  }
  for (const objective of (body.objectives ?? []) as Array<Record<string, unknown> | null>) {
    if (objective && typeof objective.display === "string")
      texts.push({
        text: objective.display,
        surface: "quest-display",
        set: (template) => {
          objective.displayTemplate = template;
        },
      });
  }
  return texts;
}
/**
 * The runtime Quest body: every text that prints a Story value gains its compiled template beside
 * the authored string, so the Quest module renders segments and never scans text. A Quest without
 * Story tokens is returned unchanged.
 */
export function compileQuestStoryTexts<T extends Record<string, unknown>>(body: T): T {
  const copy = structuredClone(body);
  for (const entry of questStoryTexts(copy)) {
    const template = compileStoryTextTemplate(entry.text, STORY_TEXT_CONTEXT[entry.surface]);
    if (storyTextReadsStory(template)) entry.set(template);
  }
  return copy;
}
const keyPattern = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
const familyFields: Record<SmartObjectiveType, string[]> = {
  condition: [],
  "kill-entity": ["entityType", "target", "progressVariableKey"],
  "interact-npc": ["npcKey", "completionVariableKey"],
  "reach-location": ["target", "completionVariableKey"],
};
const names: Record<SmartObjectiveType, string> = {
  condition: "Conditional objective",
  "kill-entity": "Kill entity",
  "interact-npc": "Interact with NPC",
  "reach-location": "Reach a location",
};
export function smartObjectiveType(nodeType: string): SmartObjectiveType | undefined {
  return SMART_OBJECTIVE_TYPES.find((type) => nodeType === `objective.${type}`);
}
export const SMART_OBJECTIVE_NODE_TYPES = SMART_OBJECTIVE_TYPES.map((type) => `objective.${type}`);
export const QUEST_OBJECTIVE_NODE_TYPES = [...SMART_OBJECTIVE_NODE_TYPES, GENERIC_OBJECTIVE_NODE_TYPE] as const;
export function isGenericObjectiveNode(nodeType: string): boolean {
  return nodeType === GENERIC_OBJECTIVE_NODE_TYPE;
}
export function isQuestObjectiveNode(nodeType: string): boolean {
  return isGenericObjectiveNode(nodeType) || !!smartObjectiveType(nodeType);
}
export const SMART_OBJECTIVE_NODE_SPECS: readonly FlowPageNodeSpec[] = SMART_OBJECTIVE_TYPES.map((type) => ({
  type: `objective.${type}`,
  label: names[type],
  hint: "A compact Quest Objective; you can expand it into basic nodes.",
  category: "condition",
  defaultConfig: {
    label: names[type],
    questRef: null,
    key: "objective:unassigned",
    publicAlias: "unassigned",
    name: "",
    display: "",
    order: 0,
  },
  referenceInputs: [{ configKey: "questRef", label: "Quest", acceptsNodeTypes: ["quest"], required: true }],
  ports: [
    { id: "visibleWhen", label: "Visible when", direction: "input", kind: "condition", valueType: "boolean" },
    ...(type === "condition"
      ? [
          {
            id: "completedWhen",
            label: "Complete when",
            direction: "input",
            kind: "condition",
            valueType: "boolean",
            required: true,
          } as const,
        ]
      : []),
    {
      id: "completed",
      label: "Completed",
      direction: "output",
      kind: "condition",
      valueType: "boolean",
      multiple: true,
    },
  ],
}));
export const GENERIC_OBJECTIVE_NODE_SPEC: FlowPageNodeSpec = {
  type: GENERIC_OBJECTIVE_NODE_TYPE,
  label: "Objective",
  hint: "A custom Objective: choose the Quest and connect one or more Conditions to the Requirements.",
  category: "condition",
  defaultConfig: {
    label: "New objective",
    questRef: null,
    key: "objective:unassigned",
    publicAlias: "unassigned",
    name: "",
    display: "",
    order: 0,
  },
  referenceInputs: [
    { configKey: "questRef", label: "Quest", acceptsNodeTypes: ["quest"], required: true },
    { configKey: "progressRef", label: "Progress", acceptsNodeTypes: ["condition.comparison"], local: true },
  ],
  ports: [
    { id: "visibleWhen", label: "Visible when", direction: "input", kind: "condition", valueType: "boolean" },
    {
      id: "requirements",
      label: "Requirements",
      direction: "input",
      kind: "condition",
      valueType: "boolean",
      multiple: true,
      required: true,
    },
    {
      id: "completed",
      label: "Completed",
      direction: "output",
      kind: "condition",
      valueType: "boolean",
      multiple: true,
    },
  ],
};

export function validObjectiveConfig(nodeType: string, config: Record<string, unknown>): boolean | undefined {
  const type = smartObjectiveType(nodeType);
  const generic = isGenericObjectiveNode(nodeType);
  if (!type && !generic) return;
  const allowed = new Set([
    "label",
    "questRef",
    "key",
    "publicAlias",
    "name",
    "display",
    "order",
    ...(type ? ["tracking", ...familyFields[type]] : ["progressRef"]),
  ]);
  if (
    Object.keys(config).some((field) => !allowed.has(field)) ||
    typeof config.key !== "string" ||
    !keyPattern.test(config.key) ||
    typeof config.publicAlias !== "string" ||
    !/^[a-z][a-z0-9_]{0,63}$/.test(config.publicAlias) ||
    typeof config.name !== "string" ||
    config.name.length > 128 ||
    typeof config.display !== "string" ||
    config.display.length > 256 ||
    storyTextTokens(config.display).some(
      (token) => token.kind === "context" && !STORY_TEXT_CONTEXT["quest-display"].includes(token.name),
    ) ||
    !Number.isInteger(config.order) ||
    Number(config.order) < 0 ||
    Number(config.order) >= 64 ||
    (config.tracking !== undefined && config.tracking !== "external")
  )
    return false;
  if (generic) return true;
  for (const field of ["progressVariableKey", "completionVariableKey", "npcKey"])
    if (config[field] !== undefined && (typeof config[field] !== "string" || !keyPattern.test(config[field])))
      return false;
  if (
    config.entityType !== undefined &&
    (typeof config.entityType !== "string" || !/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(config.entityType))
  )
    return false;
  if (config.target !== undefined) {
    if (type === "kill-entity") return isQuestObjectiveTarget(config.target);
    const target = config.target as Record<string, unknown>;
    if (
      !target ||
      typeof target !== "object" ||
      Object.keys(target).sort(compareCodeUnits).join(",") !== "key,kind" ||
      !["region", "poi"].includes(String(target.kind)) ||
      typeof target.key !== "string" ||
      !keyPattern.test(target.key)
    )
      return false;
  }
  return true;
}

export function objectiveProgressCondition(
  nodeType: string,
  config: Record<string, unknown>,
): StoryCondition | undefined {
  const type = smartObjectiveType(nodeType);
  const key = type === "kill-entity" ? config.progressVariableKey : config.completionVariableKey;
  if (typeof key !== "string" || type === "condition" || !type) return;
  if (type === "kill-entity" && !Number.isInteger(config.target)) return;
  return {
    op: type === "kill-entity" ? "gte" : "eq",
    left: { kind: "variable", variableKey: key },
    right: { kind: "literal", value: type === "kill-entity" ? Number(config.target) : true },
  };
}

export function objectiveRuntimeFields(nodeType: string, config: Record<string, unknown>): FlowQuestObjective {
  const type = smartObjectiveType(nodeType);
  if (!type && !isGenericObjectiveNode(nodeType)) throw new TypeError("Objective type not supported.");
  if (!type)
    return {
      key: String(config.key),
      publicAlias: String(config.publicAlias),
      type: "condition",
      name: String(config.name),
      ...(typeof config.display === "string" && config.display.length > 0 ? { display: config.display } : {}),
    };
  return {
    key: String(config.key),
    publicAlias: String(config.publicAlias),
    type,
    name: String(config.name),
    ...(typeof config.display === "string" && config.display.length > 0 ? { display: config.display } : {}),
    ...(config.tracking === "external" ? { tracking: "external" as const } : {}),
    ...Object.fromEntries(
      familyFields[type].filter((field) => config[field] !== undefined).map((field) => [field, config[field]]),
    ),
  };
}

function identityHash(questNodeId: string, objectiveIdentity: string): string {
  return [...sha256(new TextEncoder().encode(`${questNodeId}\0${objectiveIdentity}`))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}
export function questObjectiveNodeId(questNodeId: string, objectiveKey: string): string {
  return `objective-${identityHash(questNodeId, objectiveKey)}`;
}
export function questProgressVariableKey(questNodeId: string, objectiveNodeId: string): string {
  return `quest-progress:${identityHash(questNodeId, objectiveNodeId)}`;
}
export function generatedObjectiveVariable(
  questNodeId: string,
  objectiveNodeId: string,
  objective: FlowQuestObjective,
): CreateCompositionComponentInput | undefined {
  if (objective.type === "condition") return;
  return {
    kind: "variable",
    key: questProgressVariableKey(questNodeId, objectiveNodeId),
    label: `${objective.name.trim() || "Obiettivo"} · progresso`,
    body:
      objective.type === "kill-entity"
        ? { type: "integer", scope: "player", initialValue: 0, constraints: { min: 0, max: 1_000_000 } }
        : { type: "boolean", scope: "player", initialValue: false },
    authoringMetadata: { generatedByObjective: { questNodeId, objectiveNodeId } },
  };
}

export function objectiveNodeConfig(
  questNodeId: string,
  objective: FlowQuestObjective,
  order: number,
): Record<string, unknown> {
  return {
    label: objective.name.trim() || "New objective",
    questRef: questNodeId,
    key: objective.key,
    publicAlias: objective.publicAlias,
    name: objective.name,
    display: objective.display ?? "",
    order,
    ...(objective.tracking === "external" ? { tracking: "external" } : {}),
    ...Object.fromEntries(
      familyFields[objective.type]
        .filter((field) => objective[field] !== undefined)
        .map((field) => [field, objective[field]]),
    ),
  };
}
