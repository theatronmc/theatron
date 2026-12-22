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

/** Which projection shows a family's nodes, and so where a click on one leads (ADR-0118 §2). */
export const FAMILY_PRESENTATIONS = ["canvas", "map", "form", "list", "hidden"] as const;
export type FamilyPresentation = (typeof FAMILY_PRESENTATIONS)[number];

/** What export does with a family's nodes: keep, strip into a requirement, or refuse (ADR-0118 §5). */
export const FAMILY_PORTABILITIES = ["portable", "binding", "server-local"] as const;
export type FamilyPortability = (typeof FAMILY_PORTABILITIES)[number];

/** What a family's nodes need to run; a chapter requires the union of its nodes' (ADR-0118 §8). */
export interface FamilyRequirements {
  capabilities: readonly string[];
  features: readonly { key: FeatureKey; value: FeatureValue }[];
  extensions: readonly { id: string; range: string }[];
}

/**
 * One node family of the Composition graph (ADR-0118 §1). Every field is required: a family that
 * leaves one out, or names an unknown presentation or portability, is refused where it is defined,
 * never discovered at export.
 */
export interface NodeIdentity {
  /** Dot-separated config paths that share one allocated identity. */
  fields: readonly string[];
  optionalFields?: readonly string[];
  prefix: string;
  compact?: boolean;
  /** Resource reference kind, when this identity can be addressed by a declared resource input. */
  resourceKind?: string;
}

export type NodeReference = {
  /** Dot-separated path in config; only this declared value is a dependency. */
  path: string;
} & ({ kind: "node"; acceptsNodeTypes: readonly string[] } | { kind: "resource"; resourceKind: string });

export interface NodeFamily {
  /** The family's bounded config grammar (ADR-0102): a node's config issues, none when valid. */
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

/** Declares node families, refusing any that leaves a field out or names an unknown value. */
export function defineFamilies<const T extends Record<string, NodeFamily>>(families: T): Readonly<T> {
  for (const [name, family] of Object.entries(families)) {
    const missing = FAMILY_FIELDS.filter((field) => (family as Partial<NodeFamily>)[field] === undefined);
    if (missing.length) throw new Error(`Node family "${name}" is missing ${missing.join(", ")}`);
    const paths = new Set<string>();
    for (const identity of family.identities) {
      if (!identity.fields.length || typeof identity.prefix !== "string")
        throw new Error(`Node family "${name}" has an invalid identity`);
      for (const path of [...identity.fields, ...(identity.optionalFields ?? [])]) {
        if (
          !/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/.test(path) ||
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
        !/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/.test(reference.path) ||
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

// ---- placement-class families: where things stand on the map (ADR-0117 §2, §7) ----------------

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

/**
 * A character standing in a world — the NPC it places arrives on `subject`; one NPC may stand in
 * several. Two identities, as today: `key` is what the runtime and quests address it by (the
 * placement's `body.key`); `resourceKey` is its id in published snapshots when that differs (NPCs
 * made through MCP) or when it has no `key` (older rows, addressed by that id). New placements carry
 * `key` alone. The overrides are its per-placement properties.
 */
const placement: NodeFamily = {
  ...placementClass,
  identities: [
    { fields: ["key"], optionalFields: ["resourceKey"], prefix: "placement:", resourceKind: "npc-placement" },
  ],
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

/**
 * Where a population lives (Sprint 154e-3): a Region, by its runtime key, and one of its population
 * modules, by id. The Region keeps how many live there and when; the crowd arrives on `subject`.
 */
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

/**
 * A Region's polygon in a world (Sprint 155) — the Region arrives on `subject` — where its rules and
 * triggers apply, as the Region kind stores it: `world` and `shape`, whose vertices the kind's parse
 * orders and whose heights stay unset. The row's key is the Region's, which outlives its area.
 */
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

/**
 * A named block in a world (Sprint 155), as the world-point kind stores it — its `kind` is its family:
 * `key` is what flows, Quests and teleports address it by, `resourceKey` its row's key when that is not
 * `key`, and `config` the settings its kind reads (a point's radius and message, a spawn's yaw). A null
 * height is the ground. Its output feeds its triggers.
 */
function worldPoint(output: FlowPortSpec): NodeFamily {
  return {
    ...placementClass,
    identities: [
      { fields: ["key"], optionalFields: ["resourceKey"], prefix: `${output.id}:`, resourceKind: output.id },
    ],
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

/** A point of interest, whose triggers fire as players come near. */
const point = worldPoint({
  id: "point",
  label: "Point",
  direction: "output",
  kind: "data",
  valueType: "point",
  multiple: true,
});

/** The block where players appear in a world. */
const spawn = worldPoint({
  id: "spawn",
  label: "Spawn",
  direction: "output",
  kind: "data",
  valueType: "point",
  multiple: true,
});

// ---- the entities of an NPC page (ADR-0117 §1, §4) ----------------------------------------------

/**
 * The character: its NPC Definition v2, whose id is the node's key; `npc` hands it to placements and
 * triggers. No field is re-derived by a copy: copies of NPC pages are refused until Sprint 156
 * installs them, re-keying the character and its definition together.
 */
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

/** The name a population's inhabitants share: at most this long, and this one when nobody chose one. */
export const POPULATION_GENERIC_NAME_MAX = 32;
export const POPULATION_GENERIC_NAME_DEFAULT = "Citizen";

/**
 * A population's character (Sprint 154e-3): the name its inhabitants share, their objective and the
 * profiles that re-author one inhabitant by index — the population module's own fields, which the
 * engine's module schema holds to at save and capture. `npc` hands it to its triggers and its
 * population.
 */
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

/**
 * A conversation, opened by `action.conversation` through its id — the id is its runtime key, so a
 * dialogue two NPCs share stays one resource; installing a copy re-keys it (Sprint 156).
 */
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

/** How many inhabitant profiles a crowd holds at most, one per inhabitant index. */
export const POPULATION_PROFILES_MAX = 50;

/**
 * The fields a population profile holds: the module schema's inhabitant, which the engine holds each
 * value to. A crowd is stored as written, so any other field is refused here (Sprint 154e-3d).
 */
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

/**
 * At most 50 profiles, each on its own inhabitant index 0–49 and holding only a profile's fields;
 * their values are the module schema's.
 */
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

// ---- the character of a Region page (ADR-0117 §7, Sprint 155) ---------------------------------

/** The highest priority a Region takes: where nested Regions disagree on a rule, the higher wins. */
const REGION_PRIORITY_MAX = 1000;

/**
 * A Region: its name; its runtime key, by which population pages, parent Regions, Quest targets and
 * gameplay events address it; its row's key, `resourceKey`, when that is not its key — the Region's
 * resource identity, kept while its area is taken off and drawn again; its priority and its parent's
 * key; its rules and titles (`flags`, the Region kind's policy); and its Behaviours (`modules`, each
 * held to its module at save). `region` hands it to its area and its triggers. As for NPCs, no field
 * is re-derived by a copy: Region pages are exported from Sprint 156.
 */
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
  identities: [{ fields: ["key"], optionalFields: ["resourceKey"], prefix: "region:", resourceKind: "region" }],
  references: [{ path: "parentKey", kind: "resource", resourceKind: "region" }],
  defaultConfig: null,
};

/** What a Behaviour holds as the Region kind stores it: its id, its module's type, its config and the module's stamp. */
const BEHAVIOUR_FIELDS = ["id", "type", "config", "schemaVersion"];

/**
 * A Region's Behaviours: module instances by a unique id, each naming its module's `type` and holding
 * its config, as the Region kind stores it; what the config holds is the module's to say. No other
 * field — a canvas position, say — since the Region's body, fields and all, is what WorldGuard reads.
 */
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

/** The families that are not Flow vocabulary: what stands on the map, and the entities of NPC and Region pages. */
const ENTITY_FAMILIES = { npc, crowd, dialogue, placement, population, region, area, point, spawn } as const;

// ---- the Flow vocabulary as families (ADR-0118 §1) ---------------------------------------------

/** A quest, its objectives and its rewards open in the Quest guide; every other node in the canvas. */
function inQuestGuide(type: string): boolean {
  return type === "quest" || isQuestObjectiveNode(type) || type.startsWith("action.quest-reward-");
}

/** The keys a paste or an install re-derives from a node's new id (see `remapFlowNodes`). */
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

/** References owned by the vocabulary; nested locations are explicit, never inferred from values. */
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
  // Event filters address resource keys; they are not the identity of the event node.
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

/**
 * A Flow node is portable unless it names one of this server's own resources — a GUI, a dialogue, a
 * command — which another server does not have (dialogues become page-owned with ADR-0117 §4).
 */
function flowFamily(spec: FlowPageNodeSpec): NodeFamily {
  const feature = flowNodeRequiredFeature(spec.type);
  return {
    schema: (config) =>
      spec.type.startsWith("action.npc-")
        ? [
            ...label(config.label ?? spec.defaultConfig.label, "label"),
            ...npcActionConfigIssues(spec.type, { ...spec.defaultConfig, ...config }, true),
          ]
        : validFlowPageNodeConfig(spec.type, { ...spec.defaultConfig, ...config }, true)
          ? []
          : issue("config", "The node configuration is not valid."),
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

/** Subject-bound events use the same family grammar and ports as every other node. */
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

/**
 * Every node family the Composition graph knows: what stands on the map, the entities of NPC and
 * Region pages, and the Flow vocabulary.
 */
export const NODE_FAMILIES: Readonly<Record<string, NodeFamily>> = defineFamilies({
  ...FLOW_FAMILIES,
  ...ENTITY_FAMILIES,
  ...TRIGGER_FAMILIES,
});

export function nodeFamily(type: string): NodeFamily | undefined {
  return NODE_FAMILIES[type];
}
