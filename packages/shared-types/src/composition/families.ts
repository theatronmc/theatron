import type { FeatureKey, FeatureValue } from "../features";
import { NPC_CAPABILITIES, REGION_CAPABILITIES, WORLD_POINT_CAPABILITIES } from "../content-capabilities";
import { validateConversationDraft, type ConversationDefinition } from "../conversation";
import {
  FLOW_PAGE_NODE_SPECS,
  npcActionConfigIssues,
  validFlowPageNodeConfig,
  type FlowPageNodeSpec,
  type FlowPortSpec,
} from "../flow";
import { flowNodeRequiredFeature } from "../flow-node-features";
import { validateNpcDefinitionV2 } from "../npc-definition-v2";
import { isQuestObjectiveNode } from "../quest-objectives";
import {
  NPC_PAGE_TRIGGERS,
  REGION_PAGE_TRIGGERS,
  POINT_PAGE_TRIGGERS,
  SPAWN_PAGE_TRIGGERS,
  type PageTrigger,
} from "./page-triggers";
import {
  blockCoordinate,
  decimalCoordinate,
  issue,
  label,
  namespacedKey,
  onlyFields,
  orientation,
  position,
  properties,
  record,
  regionShape,
  world,
  type FamilyIssue,
} from "./placement-grammar";

export type { FamilyIssue } from "./placement-grammar";

export const FAMILY_PRESENTATIONS = ["canvas", "map", "form", "list", "hidden"] as const;
export type FamilyPresentation = (typeof FAMILY_PRESENTATIONS)[number];

export const FAMILY_PORTABILITIES = ["portable", "binding", "server-local"] as const;
export type FamilyPortability = (typeof FAMILY_PORTABILITIES)[number];

export interface FamilyRequirements {
  capabilities: readonly string[];
  features: readonly { key: FeatureKey; value: FeatureValue }[];
  extensions: readonly { id: string; range: string }[];
}

export interface NodeIdentity {
  /** Dot-separated config paths that share one allocated identity. */
  fields: readonly string[];
  optionalFields?: readonly string[];
  prefix: string;
  compact?: boolean;
  resourceKind?: string;
}

export type NodeReference = {
  /** Dot-separated path in config; only this declared value is a dependency. */
  path: string;
} & ({ kind: "node"; acceptsNodeTypes: readonly string[] } | { kind: "resource"; resourceKind: string });

export interface NodeFamily {
  schema: (config: Record<string, unknown>) => FamilyIssue[];
  ports: readonly FlowPortSpec[];
  presentation: FamilyPresentation;
  portability: FamilyPortability;
  requirements: FamilyRequirements;
  /** The config fields holding the keys other pages and the runtime refer to a node by; a copy re-derives them. */
  identities: readonly NodeIdentity[];
  references: readonly NodeReference[];
  defaultConfig: Readonly<Record<string, unknown>> | null;
}

export function identityFieldPaths(identity: NodeIdentity): string[] {
  return [...identity.fields, ...(identity.optionalFields ?? [])];
}

function keyWithSnapshotAlias(prefix: string, resourceKind: string): NodeIdentity {
  return { fields: ["key"], optionalFields: ["resourceKey"], prefix, resourceKind };
}

const FAMILY_FIELDS = [
  "schema",
  "ports",
  "presentation",
  "portability",
  "requirements",
  "identities",
  "references",
  "defaultConfig",
] as const;

export function defineFamilies<const T extends Record<string, NodeFamily>>(families: T): Readonly<T> {
  for (const [name, family] of Object.entries(families)) {
    const missing = FAMILY_FIELDS.filter((field) => (family as Partial<NodeFamily>)[field] === undefined);
    if (missing.length) throw new Error(`Node family "${name}" is missing ${missing.join(", ")}`);
    const paths = new Set<string>();
    for (const identity of family.identities) {
      if (!identity.fields.length || typeof identity.prefix !== "string")
        throw new Error(`Node family "${name}" has an invalid identity`);
      for (const path of identityFieldPaths(identity)) {
        if (
          !/^[a-zA-Z_]\w*(\.[a-zA-Z_]\w*)*$/.test(path) ||
          path.split(".").some((field) => ["__proto__", "prototype", "constructor"].includes(field)) ||
          paths.has(path)
        )
          throw new Error(`Node family "${name}" has an invalid identity path "${path}"`);
        paths.add(path);
      }
    }
    const referencePaths = new Set<string>();
    for (const reference of family.references) {
      if (
        !/^[a-zA-Z_]\w*(\.[a-zA-Z_]\w*)*$/.test(reference.path) ||
        reference.path.split(".").some((field) => ["__proto__", "prototype", "constructor"].includes(field)) ||
        paths.has(reference.path) ||
        referencePaths.has(reference.path) ||
        (reference.kind !== "node" && reference.kind !== "resource") ||
        (reference.kind === "resource" ? !reference.resourceKind : !reference.acceptsNodeTypes.length)
      )
        throw new Error(`Node family "${name}" has an invalid reference path "${reference.path}"`);
      referencePaths.add(reference.path);
    }
    if (!FAMILY_PRESENTATIONS.includes(family.presentation))
      throw new Error(`Node family "${name}" has an unknown presentation "${family.presentation}"`);
    if (!FAMILY_PORTABILITIES.includes(family.portability))
      throw new Error(`Node family "${name}" has an unknown portability "${family.portability}"`);
  }
  return Object.freeze(families);
}

const placementClass = {
  presentation: "map",
  portability: "binding",
  identities: [],
  references: [],
  defaultConfig: null,
} as const;
const capabilities = (list: readonly string[]): FamilyRequirements => ({
  capabilities: [...list],
  features: [],
  extensions: [],
});

const placement: NodeFamily = {
  ...placementClass,
  identities: [keyWithSnapshotAlias("placement:", "npc-placement")],
  schema: (config) => [
    ...onlyFields(config, ["label", "key", "resourceKey", "world", "position", "orientation", "overrides"]),
    ...label(config.label, "label"),
    ...(config.key === undefined && config.resourceKey === undefined
      ? issue("key", "A key, or the resource key of a placement without a key")
      : []),
    ...(config.key === undefined ? [] : namespacedKey(config.key, "key")),
    ...(config.resourceKey === undefined ? [] : namespacedKey(config.resourceKey, "resourceKey")),
    ...world(config.world, "world"),
    ...position(decimalCoordinate)(config.position, "position"),
    ...(config.orientation === undefined ? [] : orientation(config.orientation, "orientation")),
    ...(config.overrides === undefined ? [] : properties(config.overrides, "overrides")),
  ],
  ports: [{ id: "subject", label: "Character", direction: "input", kind: "data", valueType: "npc", required: true }],
  requirements: capabilities(NPC_CAPABILITIES),
};

const population: NodeFamily = {
  ...placementClass,
  references: [{ path: "region", kind: "resource", resourceKind: "region" }],
  schema: (config) => [
    ...onlyFields(config, ["region", "module"]),
    ...boundedText(config.region, "region", 129, "A Region key"),
    ...boundedText(config.module, "module", 160, "A Population module id"),
  ],
  ports: [{ id: "subject", label: "Population", direction: "input", kind: "data", valueType: "npc", required: true }],
  requirements: capabilities(NPC_CAPABILITIES),
};

const area: NodeFamily = {
  ...placementClass,
  schema: (config) => [
    ...onlyFields(config, ["world", "shape"]),
    ...world(config.world, "world"),
    ...regionShape(config.shape, "shape"),
  ],
  ports: [{ id: "subject", label: "Region", direction: "input", kind: "data", valueType: "region", required: true }],
  requirements: capabilities(REGION_CAPABILITIES),
};

function worldPoint(output: FlowPortSpec): NodeFamily {
  return {
    ...placementClass,
    identities: [keyWithSnapshotAlias(`${output.id}:`, output.id)],
    schema: (config) => [
      ...onlyFields(config, ["label", "key", "resourceKey", "world", "x", "z", "y", "config"]),
      ...label(config.label, "label"),
      ...boundedText(config.key, "key", 129, "The point key"),
      ...(config.resourceKey === undefined ? [] : namespacedKey(config.resourceKey, "resourceKey")),
      ...world(config.world, "world"),
      ...blockCoordinate(config.x, "x"),
      ...blockCoordinate(config.z, "z"),
      ...(config.y === null ? [] : blockCoordinate(config.y, "y")),
      ...(record(config.config) ? [] : issue("config", "The point settings")),
    ],
    ports: [output],
    requirements: capabilities(WORLD_POINT_CAPABILITIES),
  };
}

const point = worldPoint({
  id: "point",
  label: "Point",
  direction: "output",
  kind: "data",
  valueType: "point",
  multiple: true,
});

const spawn = worldPoint({
  id: "spawn",
  label: "Spawn",
  direction: "output",
  kind: "data",
  valueType: "point",
  multiple: true,
});

const npc: NodeFamily = {
  schema: (config) => [
    ...onlyFields(config, ["label", "key", "definition"]),
    ...label(config.label, "label"),
    ...namespacedKey(config.key, "key"),
    ...npcDefinition(config.definition, config.key),
  ],
  ports: [{ id: "npc", label: "NPC", direction: "output", kind: "data", valueType: "npc", multiple: true }],
  presentation: "form",
  portability: "portable",
  requirements: capabilities(NPC_CAPABILITIES),
  identities: [{ fields: ["key", "definition.id"], prefix: "npc:", resourceKind: "npc" }],
  references: [],
  defaultConfig: null,
};

export const POPULATION_GENERIC_NAME_MAX = 32;
export const POPULATION_GENERIC_NAME_DEFAULT = "Citizen";

const crowd: NodeFamily = {
  schema: (config) => [
    ...onlyFields(config, ["label", "genericName", "goal", "inhabitants"]),
    ...label(config.label, "label"),
    ...(config.genericName === undefined
      ? []
      : boundedText(
          config.genericName,
          "genericName",
          POPULATION_GENERIC_NAME_MAX,
          `A common name of 1–${POPULATION_GENERIC_NAME_MAX} characters`,
        )),
    ...(config.goal === undefined || record(config.goal) ? [] : issue("goal", "A goal")),
    ...inhabitantProfiles(config.inhabitants),
  ],
  ports: [{ id: "npc", label: "NPC", direction: "output", kind: "data", valueType: "npc", multiple: true }],
  presentation: "form",
  portability: "portable",
  requirements: capabilities(NPC_CAPABILITIES),
  identities: [],
  references: [],
  defaultConfig: null,
};

const dialogue: NodeFamily = {
  schema: (config) => [
    ...onlyFields(config, ["label", "conversation"]),
    ...label(config.label, "label"),
    ...conversation(config.conversation),
  ],
  ports: [],
  presentation: "form",
  portability: "portable",
  requirements: capabilities([]),
  identities: [{ fields: ["conversation.id"], prefix: "", resourceKind: "conversation" }],
  references: [],
  defaultConfig: null,
};

function npcDefinition(value: unknown, key: unknown): FamilyIssue[] {
  const issues = validateNpcDefinitionV2(value).issues.map((entry) => ({
    path: entry.path ? `definition.${entry.path}` : "definition",
    message: entry.message,
  }));
  return record(value) && value.id !== key
    ? [...issues, { path: "definition.id", message: "The definition id is the NPC key" }]
    : issues;
}

export const POPULATION_PROFILES_MAX = 50;

export const POPULATION_PROFILE_FIELDS = [
  "index",
  "name",
  "skin",
  "skinSource",
  "character",
  "movement",
  "speed",
  "pauseSeconds",
  "equipment",
  "lookClose",
  "pose",
  "nameplate",
  "goal",
  "patrol",
  "inventory",
  "properties",
] as const;
export type PopulationProfileField = (typeof POPULATION_PROFILE_FIELDS)[number];

function inhabitantProfiles(value: unknown): FamilyIssue[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > POPULATION_PROFILES_MAX)
    return issue("inhabitants", `At most ${POPULATION_PROFILES_MAX} inhabitant profiles`);
  const seen = new Set<unknown>();
  return value.flatMap((profile, at) => {
    const index = record(profile) ? profile.index : undefined;
    const valid =
      Number.isInteger(index) &&
      (index as number) >= 0 &&
      (index as number) < POPULATION_PROFILES_MAX &&
      !seen.has(index);
    seen.add(index);
    return [
      ...(valid
        ? []
        : issue(
            `inhabitants.${at}.index`,
            `An integer index between 0 and ${POPULATION_PROFILES_MAX - 1}, for one profile only`,
          )),
      ...(record(profile) ? onlyFields(profile, POPULATION_PROFILE_FIELDS, `inhabitants.${at}.`) : []),
    ];
  });
}

function boundedText(value: unknown, path: string, max: number, message: string): FamilyIssue[] {
  return typeof value === "string" && value.length >= 1 && value.length <= max ? [] : issue(path, message);
}

function conversation(value: unknown): FamilyIssue[] {
  if (!record(value) || typeof value.id !== "string" || !Array.isArray(value.nodes) || !Array.isArray(value.edges))
    return issue("conversation", "A dialogue");
  return validateConversationDraft(value as unknown as ConversationDefinition).issues.map((entry) => ({
    path: entry.nodeId ? `conversation.nodes.${entry.nodeId}` : "conversation",
    message: entry.message,
  }));
}

const REGION_PRIORITY_MAX = 1000;

const region: NodeFamily = {
  schema: (config) => [
    ...onlyFields(config, ["label", "key", "resourceKey", "priority", "parentKey", "flags", "modules"]),
    ...label(config.label, "label"),
    ...boundedText(config.key, "key", 129, "A Region key"),
    ...(config.resourceKey === undefined ? [] : namespacedKey(config.resourceKey, "resourceKey")),
    ...(Number.isInteger(config.priority) &&
    (config.priority as number) >= 0 &&
    (config.priority as number) <= REGION_PRIORITY_MAX
      ? []
      : issue("priority", `An integer priority between 0 and ${REGION_PRIORITY_MAX}`)),
    ...(config.parentKey === null ? [] : boundedText(config.parentKey, "parentKey", 129, "The parent Region key")),
    ...(record(config.flags) ? [] : issue("flags", "The Region rules")),
    ...regionBehaviours(config.modules),
  ],
  ports: [{ id: "region", label: "Region", direction: "output", kind: "data", valueType: "region", multiple: true }],
  presentation: "form",
  portability: "portable",
  requirements: capabilities(REGION_CAPABILITIES),
  identities: [keyWithSnapshotAlias("region:", "region")],
  references: [{ path: "parentKey", kind: "resource", resourceKind: "region" }],
  defaultConfig: null,
};

const BEHAVIOUR_FIELDS = ["id", "type", "config", "schemaVersion"];

function regionBehaviours(value: unknown): FamilyIssue[] {
  if (!Array.isArray(value)) return issue("modules", "A list of Behaviors");
  const seen = new Set<unknown>();
  return value.flatMap((module, at) => {
    if (!record(module)) return issue(`modules.${at}`, "A Behavior with a unique id, a type and its configuration");
    const valid =
      typeof module.id === "string" &&
      module.id.length > 0 &&
      !seen.has(module.id) &&
      typeof module.type === "string" &&
      module.type.length > 0 &&
      record(module.config) &&
      (module.schemaVersion === undefined || Number.isInteger(module.schemaVersion));
    seen.add(module.id);
    return valid
      ? onlyFields(module, BEHAVIOUR_FIELDS, `modules.${at}.`)
      : issue(`modules.${at}`, "A Behavior with a unique id, a type and its configuration");
  });
}

const ENTITY_FAMILIES = { npc, crowd, dialogue, placement, population, region, area, point, spawn } as const;

function inQuestGuide(type: string): boolean {
  return type === "quest" || isQuestObjectiveNode(type) || type.startsWith("action.quest-reward-");
}

function flowIdentities(type: string): readonly NodeIdentity[] {
  if (type === "quest")
    return [
      { fields: ["questKey"], prefix: "quest:", resourceKind: "quest" },
      { fields: ["publicAlias"], prefix: "quest_", compact: true },
    ];
  if (isQuestObjectiveNode(type))
    return [
      { fields: ["key"], prefix: "objective:", resourceKind: "objective" },
      { fields: ["publicAlias"], prefix: "objective_", compact: true },
    ];
  return type.startsWith("action.quest-reward-")
    ? [{ fields: ["key"], prefix: "reward:", resourceKind: "reward" }]
    : [];
}

function flowReferences(spec: FlowPageNodeSpec): readonly NodeReference[] {
  const references: NodeReference[] = [
    ...(spec.referenceInputs ?? []).map((input): NodeReference => ({
      path: input.configKey,
      kind: "node",
      acceptsNodeTypes: input.acceptsNodeTypes,
    })),
    ...(spec.resourceInputs ?? []).map((input): NodeReference => ({
      path: input.configKey,
      kind: "resource",
      resourceKind: input.resourceKind,
    })),
  ];
  if (["action.player-teleport", "action.npc-movement"].includes(spec.type))
    references.push(
      { path: "destination.pointKey", kind: "resource", resourceKind: "point" },
      { path: "destination.spawnKey", kind: "resource", resourceKind: "spawn" },
    );
  if (["action.player-checkpoint", "action.visual-lightning"].includes(spec.type))
    references.push({ path: "pointKey", kind: "resource", resourceKind: "point" });
  if (spec.type.startsWith("event."))
    for (const [field, resourceKind] of Object.entries({
      npcKey: "npc",
      regionKey: "region",
      questKey: "quest",
      objectiveKey: "objective",
      variableKey: "story-variable",
    }))
      if (Object.hasOwn(spec.defaultConfig, field)) references.push({ path: field, kind: "resource", resourceKind });
  return references;
}

function flowFamily(spec: FlowPageNodeSpec): NodeFamily {
  const feature = flowNodeRequiredFeature(spec.type);
  return {
    schema: (config) => {
      if (spec.type.startsWith("action.npc-"))
        return [
          ...label(config.label ?? spec.defaultConfig.label, "label"),
          ...npcActionConfigIssues(spec.type, { ...spec.defaultConfig, ...config }, true),
        ];
      return validFlowPageNodeConfig(spec.type, { ...spec.defaultConfig, ...config }, true)
        ? []
        : issue("config", "The node configuration is not valid.");
    },
    ports: spec.ports,
    presentation: inQuestGuide(spec.type) ? "form" : "canvas",
    portability: spec.resourceInputs?.length ? "server-local" : "portable",
    requirements: { capabilities: spec.requiredCapabilities ?? [], features: feature ? [feature] : [], extensions: [] },
    identities: flowIdentities(spec.type),
    references: flowReferences(spec),
    defaultConfig: spec.defaultConfig,
  };
}

const FLOW_FAMILIES: Readonly<Record<string, NodeFamily>> = Object.fromEntries(
  FLOW_PAGE_NODE_SPECS.map((spec) => {
    if (spec.type in ENTITY_FAMILIES) throw new Error(`Flow node type "${spec.type}" collides with an entity family`);
    return [spec.type, flowFamily(spec)];
  }),
);

function triggerFamily(trigger: PageTrigger): NodeFamily {
  const feature = flowNodeRequiredFeature(trigger.spec.type);
  return {
    schema: trigger.configIssues,
    ports: [trigger.subject.input, ...trigger.spec.ports],
    presentation: "canvas",
    portability: "portable",
    requirements: {
      capabilities: trigger.spec.requiredCapabilities ?? [],
      features: feature ? [feature] : [],
      extensions: [],
    },
    identities: [],
    references: [],
    defaultConfig: trigger.defaultConfig,
  };
}

const TRIGGER_FAMILIES: Readonly<Record<string, NodeFamily>> = Object.fromEntries(
  [...NPC_PAGE_TRIGGERS, ...REGION_PAGE_TRIGGERS, ...POINT_PAGE_TRIGGERS, ...SPAWN_PAGE_TRIGGERS].map((trigger) => {
    if (trigger.spec.type in FLOW_FAMILIES || trigger.spec.type in ENTITY_FAMILIES)
      throw new Error(`Trigger type "${trigger.spec.type}" collides with a node family`);
    return [trigger.spec.type, triggerFamily(trigger)];
  }),
);

export const NODE_FAMILIES: Readonly<Record<string, NodeFamily>> = defineFamilies({
  ...FLOW_FAMILIES,
  ...ENTITY_FAMILIES,
  ...TRIGGER_FAMILIES,
});

export function nodeFamily(type: string): NodeFamily | undefined {
  return NODE_FAMILIES[type];
}

export function requireNodeFamily(type: string): NodeFamily {
  const family = nodeFamily(type);
  if (!family) throw new Error(`Unknown node family "${type}"`);
  return family;
}
