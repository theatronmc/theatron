export const GLOBAL_GAMEPLAY_RUNTIME_CAPABILITY = "flow:gameplay-events";
export const DEFAULT_GAMEPLAY_EVENT_SOURCE_CAPABILITY = "theatron:flow-events";

import type { FlowNodeSpec, FlowPageNodeSpec, FlowPortSpec, FlowValueType } from "./flow";

/**
 * Provider neutral event families understood by the first Global Flow catalog.
 *
 * These names are part of the authoring wire contract. Adapters may use Bukkit,
 * Citizens or another provider internally, but published graphs only contain one
 * of these stable identifiers.
 */
export const GLOBAL_GAMEPLAY_EVENT_TYPES = [
  "player.join",
  "player.respawn",
  "block.break",
  "block.place",
  "block.interact",
  "entity.kill",
  "item.pickup",
  "npc.interaction",
  "region.enter",
  "region.exit",
  "story.variable-changed",
  "player.quit",
  "player.death",
  "player.world-change",
  "player.teleport",
  "player.kill-player",
  "player.gamemode-change",
  "player.held-slot-change",
  "item.consume",
  "item.drop",
  "item.craft",
  "item.equip",
  "item.unequip",
  "player.hit-entity",
  "player.damaged",
  "projectile.hit-block",
  "projectile.hit-entity",
  "quest.started",
  "quest.completed",
  "quest.status-changed",
  "objective.progressed",
  "objective.completed",
  "npc.attacked",
  "npc.died",
] as const;

export type GlobalGameplayEventType = (typeof GLOBAL_GAMEPLAY_EVENT_TYPES)[number];
export type GameplayEventType = GlobalGameplayEventType;

export const GLOBAL_GAMEPLAY_EVENT_NODE_TYPES = [
  "event.player-join",
  "event.player-respawn",
  "event.block-break",
  "event.block-place",
  "event.block-interaction",
  "event.entity-kill",
  "event.item-pickup",
  "event.npc-interaction",
  "event.region-enter",
  "event.region-exit",
  "event.variable-changed",
  "event.player-quit",
  "event.player-death",
  "event.player-world-change",
  "event.player-teleport",
  "event.player-kill-player",
  "event.player-gamemode-change",
  "event.player-held-slot-change",
  "event.item-consume",
  "event.item-drop",
  "event.item-craft",
  "event.item-equip",
  "event.item-unequip",
  "event.player-hit-entity",
  "event.player-damaged",
  "event.projectile-hit-block",
  "event.projectile-hit-entity",
  "event.quest-started",
  "event.quest-completed",
  "event.quest-status-changed",
  "event.objective-progressed",
  "event.objective-completed",
  "event.npc-attacked",
  "event.npc-died",
] as const;

export type GlobalGameplayEventNodeType = (typeof GLOBAL_GAMEPLAY_EVENT_NODE_TYPES)[number];

export interface GlobalGameplayEventBaseConfig<EventType extends GlobalGameplayEventType = GlobalGameplayEventType> {
  label: string;
  eventType: EventType;
}

export interface GlobalGameplayAmountFilter {
  operator: GameplayEventFilterOperator;
  value: number;
}

/** Strict authoring shapes for the initial event palette. Optional filters mean "all". */
export type GlobalGameplayEventNodeConfig =
  | GlobalGameplayEventBaseConfig<"player.join">
  | GlobalGameplayEventBaseConfig<"player.respawn">
  | (GlobalGameplayEventBaseConfig<"block.break"> & { blockKey?: string | null })
  | (GlobalGameplayEventBaseConfig<"block.place"> & { blockKey?: string | null })
  | (GlobalGameplayEventBaseConfig<"block.interact"> & {
      blockKey?: string | null;
      interaction?: "right-click" | "left-click" | null;
    })
  | (GlobalGameplayEventBaseConfig<"entity.kill"> & { entityType?: string | null })
  | (GlobalGameplayEventBaseConfig<"item.pickup"> & {
      itemKey?: string | null;
      amount?: GlobalGameplayAmountFilter | null;
    })
  | (GlobalGameplayEventBaseConfig<"npc.interaction"> & { npcKey?: string | null })
  | (GlobalGameplayEventBaseConfig<"region.enter"> & { regionKey?: string | null })
  | (GlobalGameplayEventBaseConfig<"region.exit"> & { regionKey?: string | null })
  | (GlobalGameplayEventBaseConfig<"story.variable-changed"> & { variableKey?: string | null })
  | ExpandedGlobalGameplayEventNodeConfig;

export type ExpandedGlobalGameplayEventNodeConfig = GlobalGameplayEventBaseConfig<
  Exclude<
    GlobalGameplayEventType,
    | "player.join"
    | "player.respawn"
    | "block.break"
    | "block.place"
    | "block.interact"
    | "entity.kill"
    | "item.pickup"
    | "npc.interaction"
    | "region.enter"
    | "region.exit"
    | "story.variable-changed"
  >
> &
  Record<string, unknown>;

export type GameplayEventPrimitive = string | number | boolean | null;

/** Event-time values are intentionally a bounded primitive map. */
export interface NormalizedGameplayEventOccurrence<
  EventType extends GlobalGameplayEventType = GlobalGameplayEventType,
> {
  occurrenceId: string;
  eventType: EventType;
  playerUuid: string | null;
  context: Readonly<Record<string, GameplayEventPrimitive>>;
  /** Values used by the subscriber index; this is never an arbitrary object path. */
  filterKeys: Readonly<Record<string, GameplayEventPrimitive>>;
  /** Capability that captured this occurrence; used for diagnostics and source ownership. */
  sourceCapability?: string;
  /** Optional source-owned causation identity used for deduplication and diagnostics. */
  causationId?: string;
  occurredAt?: string;
}

export type GameplayEventOccurrence = NormalizedGameplayEventOccurrence;
export type GlobalGameplayEventOccurrence = NormalizedGameplayEventOccurrence;

export interface GameplayEventContextPort {
  key: string;
  portId: string;
  label: string;
  valueType: FlowValueType;
  required?: boolean;
}

export type GameplayEventFilterOperator = "eq" | "gte" | "lte";

export interface GameplayEventFilterSpec {
  key: string;
  configKey: string;
  label: string;
  valueType: FlowValueType;
  operators?: readonly GameplayEventFilterOperator[];
  required?: boolean;
}

export interface GlobalGameplayEventDescriptor {
  eventType: GlobalGameplayEventType;
  nodeType: GlobalGameplayEventNodeType;
  label: string;
  hint: string;
  searchTerms: readonly string[];
  contextPorts: readonly GameplayEventContextPort[];
  filters: readonly GameplayEventFilterSpec[];
  requiredCapabilities: readonly string[];
  playerAttribution: "required" | "optional";
}

const executionOutput: FlowPortSpec = {
  id: "out",
  label: "When it happens",
  direction: "output",
  kind: "execution",
  valueType: "flow",
  multiple: true,
};

function contextPort(key: string, label: string, valueType: FlowValueType, required = false): GameplayEventContextPort {
  return { key, portId: key, label, valueType, ...(required ? { required: true } : {}) };
}

function eventPorts(): FlowPortSpec[] {
  // Event context belongs to occurrence matching and downstream runtime state.
  // Creators configure filters on this node; player/item/quantity are not wires.
  return [executionOutput];
}

const player = contextPort("player", "Player", "player", true);

const INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS: readonly GlobalGameplayEventDescriptor[] = [
  {
    eventType: "player.join",
    nodeType: "event.player-join",
    label: "Player join",
    hint: "Fires when a player joins the server.",
    searchTerms: ["join", "login", "connect", "enter"],
    contextPorts: [player],
    filters: [],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "player.respawn",
    nodeType: "event.player-respawn",
    label: "Player respawn",
    hint: "Fires when a player respawns.",
    searchTerms: ["respawn", "revive", "rebirth"],
    contextPorts: [player],
    filters: [],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "block.break",
    nodeType: "event.block-break",
    label: "Block break",
    hint: "Fires when a player breaks a block.",
    searchTerms: ["block", "break", "mine", "destroy"],
    contextPorts: [player, contextPort("blockKey", "Block", "block-key", true)],
    filters: [{ key: "blockKey", configKey: "blockKey", label: "Block", valueType: "block-key" }],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "block.place",
    nodeType: "event.block-place",
    label: "Block place",
    hint: "Fires when a player places a block.",
    searchTerms: ["block", "place", "build", "construction"],
    contextPorts: [player, contextPort("blockKey", "Block", "block-key", true)],
    filters: [{ key: "blockKey", configKey: "blockKey", label: "Block", valueType: "block-key" }],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "block.interact",
    nodeType: "event.block-interaction",
    label: "Block interaction",
    hint: "Fires when a player right-clicks or left-clicks a block.",
    searchTerms: ["block", "interact", "interaction", "click"],
    contextPorts: [
      player,
      contextPort("blockKey", "Block", "block-key", true),
      contextPort("interaction", "Interaction", "block-interaction", true),
    ],
    filters: [
      { key: "blockKey", configKey: "blockKey", label: "Block", valueType: "block-key" },
      { key: "interaction", configKey: "interaction", label: "Interaction", valueType: "block-interaction" },
    ],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "entity.kill",
    nodeType: "event.entity-kill",
    label: "Entity kill",
    hint: "Fires when an attributable player kills an entity.",
    searchTerms: ["kill", "slay", "mob", "entity"],
    contextPorts: [player, contextPort("entityType", "Entity type", "entity-type", true)],
    filters: [{ key: "entityType", configKey: "entityType", label: "Entity type", valueType: "entity-type" }],
    requiredCapabilities: ["flow", "mob"],
    playerAttribution: "required",
  },
  {
    eventType: "item.pickup",
    nodeType: "event.item-pickup",
    label: "Item pickup",
    hint: "Fires when a player picks up an item.",
    searchTerms: ["pickup", "collect", "item"],
    contextPorts: [
      player,
      contextPort("itemKey", "Item", "item-key", true),
      contextPort("amount", "Amount", "integer", true),
    ],
    filters: [
      { key: "itemKey", configKey: "itemKey", label: "Item", valueType: "item-key" },
      { key: "amount", configKey: "amount", label: "Amount", valueType: "integer", operators: ["eq", "gte", "lte"] },
    ],
    requiredCapabilities: ["flow", "player"],
    playerAttribution: "required",
  },
  {
    eventType: "npc.interaction",
    nodeType: "event.npc-interaction",
    label: "NPC interaction",
    hint: "Fires when a player interacts with a semantic NPC.",
    searchTerms: ["npc", "interaction", "dialogue", "click"],
    contextPorts: [
      player,
      contextPort("npcKey", "NPC", "npc-key", true),
      contextPort("interactionContext", "Interaction context", "interaction-context"),
    ],
    filters: [{ key: "npcKey", configKey: "npcKey", label: "NPC", valueType: "npc-key" }],
    requiredCapabilities: ["flow", "npc"],
    playerAttribution: "required",
  },
  {
    eventType: "region.enter",
    nodeType: "event.region-enter",
    label: "Region enter",
    hint: "Fires when a player enters a Region.",
    searchTerms: ["region", "enter", "entry", "zone"],
    contextPorts: [player, contextPort("regionKey", "Region", "region-key", true)],
    filters: [{ key: "regionKey", configKey: "regionKey", label: "Region", valueType: "region-key" }],
    requiredCapabilities: ["flow", "region:polygon"],
    playerAttribution: "required",
  },
  {
    eventType: "region.exit",
    nodeType: "event.region-exit",
    label: "Region exit",
    hint: "Fires when a player leaves a Region.",
    searchTerms: ["region", "exit", "leave", "zone"],
    contextPorts: [player, contextPort("regionKey", "Region", "region-key", true)],
    filters: [{ key: "regionKey", configKey: "regionKey", label: "Region", valueType: "region-key" }],
    requiredCapabilities: ["flow", "region:polygon"],
    playerAttribution: "required",
  },
  {
    eventType: "story.variable-changed",
    nodeType: "event.variable-changed",
    label: "Variable changed",
    hint: "Fires when a story Variable changes.",
    searchTerms: ["variable", "changed", "story"],
    contextPorts: [
      contextPort("player", "Player", "player"),
      contextPort("variableKey", "Variable", "variable-key", true),
      contextPort("previousValue", "Previous value", "story-value"),
      contextPort("newValue", "New value", "story-value", true),
    ],
    filters: [{ key: "variableKey", configKey: "variableKey", label: "Variable", valueType: "variable-key" }],
    requiredCapabilities: ["flow", "story-state"],
    playerAttribution: "optional",
  },
] as const;

const P0_GLOBAL_GAMEPLAY_EVENT_DEFINITIONS: ReadonlyArray<{
  eventType: Exclude<GlobalGameplayEventType, (typeof INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS)[number]["eventType"]>;
  nodeType: Exclude<
    GlobalGameplayEventNodeType,
    (typeof INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS)[number]["nodeType"]
  >;
  label: string;
  hint: string;
  context: ReadonlyArray<[string, string, FlowValueType, boolean?]>;
  filters?: ReadonlyArray<[string, string, FlowValueType]>;
  requiredCapabilities?: readonly string[];
  playerAttribution?: "required" | "optional";
}> = [
  ["player.quit", "event.player-quit", "Player quits"],
  ["player.death", "event.player-death", "Player dies"],
  ["player.world-change", "event.player-world-change", "Changes world"],
  ["player.teleport", "event.player-teleport", "Player teleported"],
  ["player.kill-player", "event.player-kill-player", "Player kills player"],
  ["player.gamemode-change", "event.player-gamemode-change", "Changes game mode"],
  ["player.held-slot-change", "event.player-held-slot-change", "Changes selected slot"],
  ["item.consume", "event.item-consume", "Consumes item"],
  ["item.drop", "event.item-drop", "Drops item"],
  ["item.craft", "event.item-craft", "Crafts item"],
  ["item.equip", "event.item-equip", "Equips item"],
  ["item.unequip", "event.item-unequip", "Unequips item"],
  ["player.hit-entity", "event.player-hit-entity", "Player hits entity"],
  ["player.damaged", "event.player-damaged", "Player takes damage"],
  ["projectile.hit-block", "event.projectile-hit-block", "Projectile hits block"],
  ["projectile.hit-entity", "event.projectile-hit-entity", "Projectile hits entity"],
  ["quest.started", "event.quest-started", "Quest started"],
  ["quest.completed", "event.quest-completed", "Quest completed"],
  ["quest.status-changed", "event.quest-status-changed", "Quest status changed"],
  ["objective.progressed", "event.objective-progressed", "Objective progressed"],
  ["objective.completed", "event.objective-completed", "Objective completed"],
  ["npc.attacked", "event.npc-attacked", "NPC attacked"],
  ["npc.died", "event.npc-died", "NPC killed"],
].map(([eventType, nodeType, label]) => ({
  eventType,
  nodeType,
  label,
  hint: `Fires when this happens: ${label.toLowerCase()}.`,
  context: [["player", "Player", "player", true]],
  requiredCapabilities: p0RequiredCapabilities(eventType as GlobalGameplayEventType),
  playerAttribution: p0AllowsServerOccurrence(eventType as GlobalGameplayEventType) ? "optional" : "required",
})) as unknown as ReadonlyArray<{
  eventType: Exclude<GlobalGameplayEventType, (typeof INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS)[number]["eventType"]>;
  nodeType: Exclude<
    GlobalGameplayEventNodeType,
    (typeof INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS)[number]["nodeType"]
  >;
  label: string;
  hint: string;
  context: ReadonlyArray<[string, string, FlowValueType, boolean?]>;
  filters?: ReadonlyArray<[string, string, FlowValueType]>;
  requiredCapabilities?: readonly string[];
  playerAttribution?: "required" | "optional";
}>;

function p0RequiredCapabilities(eventType: GlobalGameplayEventType): readonly string[] {
  if (["npc.attacked", "npc.died"].includes(eventType)) return ["flow", "npc"];
  if (
    [
      "quest.started",
      "quest.completed",
      "quest.status-changed",
      "objective.progressed",
      "objective.completed",
    ].includes(eventType)
  )
    return ["flow", "quest-runtime", "player"];
  // Vanilla Paper listeners provide these occurrences directly. Content remains
  // an optional contributor for custom item/projectile semantics, not a runtime
  // prerequisite for native triggers.
  if (
    ["item.consume", "item.equip", "item.unequip", "projectile.hit-block", "projectile.hit-entity"].includes(eventType)
  )
    return ["flow", "player"];
  return ["flow", "player"];
}

const P0_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS: readonly GlobalGameplayEventDescriptor[] =
  P0_GLOBAL_GAMEPLAY_EVENT_DEFINITIONS.map((definition) => ({
    eventType: definition.eventType,
    nodeType: definition.nodeType,
    label: definition.label,
    hint: definition.hint,
    searchTerms: [definition.eventType, definition.label.toLowerCase()],
    contextPorts: p0ContextPorts(definition).map(([key, label, valueType, required]) =>
      contextPort(key, label, valueType, required),
    ),
    filters: (definition.filters ?? p0FilterSpecs(definition.eventType)).map(([key, configKey, valueType]) => ({
      key,
      configKey,
      label: key,
      valueType,
    })),
    requiredCapabilities: definition.requiredCapabilities ?? ["flow"],
    playerAttribution:
      definition.playerAttribution ?? (p0AllowsServerOccurrence(definition.eventType) ? "optional" : "required"),
  }));

function p0ContextPorts(
  definition: (typeof P0_GLOBAL_GAMEPLAY_EVENT_DEFINITIONS)[number],
): ReadonlyArray<[string, string, FlowValueType, boolean?]> {
  const base = [...definition.context];
  if (p0AllowsServerOccurrence(definition.eventType)) base[0] = ["player", "Player", "player", false];
  const add = (...ports: Array<[string, string, FlowValueType, boolean?]>) => base.push(...ports);
  switch (definition.eventType) {
    case "player.death":
      add(["cause", "Cause", "string"], ["killer", "Killer", "player"]);
      break;
    case "player.teleport":
      add(["fromWorld", "Previous world", "string"], ["toWorld", "Next world", "string"], ["cause", "Cause", "string"]);
      break;
    case "player.world-change":
      add(["fromWorld", "Previous world", "string"], ["toWorld", "Next world", "string", true]);
      break;
    case "player.kill-player":
      add(["victim", "Victim", "player"], ["weapon", "Weapon", "item-key"]);
      break;
    case "player.gamemode-change":
      add(["previousGameMode", "Previous mode", "string"], ["newGameMode", "New mode", "string", true]);
      break;
    case "player.held-slot-change":
      add(
        ["previousSlot", "Previous slot", "integer"],
        ["newSlot", "New slot", "integer", true],
        ["itemKey", "Item", "item-key"],
      );
      break;
    case "item.consume":
    case "item.drop":
    case "item.craft":
    case "item.equip":
    case "item.unequip":
      add(
        ["itemKey", "Item", "item-key", true],
        ["amount", "Amount", "integer", true],
        ["hand", "Hand", "string"],
        ["equipmentSlot", "Equipment slot", "string"],
        ["recipeKey", "Recipe", "string"],
      );
      break;
    case "player.hit-entity":
      add(
        ["entityType", "Entity", "entity-type", true],
        ["amount", "Damage", "number"],
        ["weapon", "Weapon", "item-key"],
      );
      break;
    case "player.damaged":
      add(["cause", "Cause", "string"], ["attacker", "Attacker", "entity-type"], ["amount", "Damage", "number"]);
      break;
    case "projectile.hit-entity":
      add(
        ["projectile", "Projectile", "entity-type"],
        ["entityType", "Entity", "entity-type", true],
        ["amount", "Damage", "number", true],
      );
      break;
    case "npc.attacked":
      add(
        ["npcKey", "NPC", "npc-key", true],
        ["attacker", "Attacker", "entity-type"],
        ["entityType", "Entity", "entity-type"],
        ["amount", "Damage", "number"],
      );
      break;
    case "npc.died":
      add(["npcKey", "NPC", "npc-key", true], ["killer", "Killer", "player"]);
      break;
    case "projectile.hit-block":
      add(["projectile", "Projectile", "entity-type"], ["blockKey", "Block", "block-key", true]);
      break;
    case "quest.started":
    case "quest.completed":
    case "quest.status-changed":
      add(
        ["questKey", "Quest", "variable-key", true],
        ["previousStatus", "Previous status", "string"],
        ["newStatus", "New status", "string"],
        ["status", "Status", "string"],
      );
      break;
    case "objective.progressed":
      add(
        ["questKey", "Quest", "variable-key", true],
        ["objectiveKey", "Objective", "variable-key", true],
        ["previousProgress", "Previous progress", "number"],
        ["progress", "Progress", "number", true],
      );
      break;
    case "objective.completed":
      add(["questKey", "Quest", "variable-key", true], ["objectiveKey", "Objective", "variable-key", true]);
      break;
    default:
      break;
  }
  return base;
}

function p0FilterSpecs(eventType: GlobalGameplayEventType): ReadonlyArray<[string, string, FlowValueType]> {
  if (["item.consume", "item.drop", "item.craft", "item.equip", "item.unequip"].includes(eventType))
    return [["itemKey", "itemKey", "item-key"]];
  if (["player.hit-entity", "projectile.hit-entity"].includes(eventType))
    return [["entityType", "entityType", "entity-type"]];
  if (eventType === "npc.attacked") return [["npcKey", "npcKey", "npc-key"]];
  if (eventType === "npc.died") return [["npcKey", "npcKey", "npc-key"]];
  if (eventType === "projectile.hit-block") return [["blockKey", "blockKey", "block-key"]];
  if (["quest.started", "quest.completed", "quest.status-changed"].includes(eventType))
    return [["questKey", "questKey", "variable-key"]];
  if (["objective.progressed", "objective.completed"].includes(eventType))
    return [["objectiveKey", "objectiveKey", "variable-key"]];
  return [];
}

function p0AllowsServerOccurrence(eventType: GlobalGameplayEventType): boolean {
  return ["quest.started", "quest.completed", "quest.status-changed", "npc.attacked", "npc.died"].includes(eventType);
}

export const GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS: readonly GlobalGameplayEventDescriptor[] = [
  ...INITIAL_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS,
  ...P0_GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS,
];

/** Descriptive aliases keep the catalog discoverable for editor integrations. */
export const GLOBAL_GAMEPLAY_EVENT_CATALOG = GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS;
export const GLOBAL_GAMEPLAY_EVENTS = GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS;

// Quest completion is authored and compiled by the durable Quest completion plan.
// Keep its occurrence schema for runtime normalization, without claiming a generic Flow node.
const globalFlowEventDescriptors = GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS.filter(
  (descriptor) => descriptor.eventType !== "quest.completed",
);

const descriptorByNodeType = new Map<string, GlobalGameplayEventDescriptor>(
  globalFlowEventDescriptors.map((descriptor) => [descriptor.nodeType, descriptor]),
);
const descriptorByEventType = new Map<string, GlobalGameplayEventDescriptor>(
  GLOBAL_GAMEPLAY_EVENT_DESCRIPTORS.map((descriptor) => [descriptor.eventType, descriptor]),
);

export function globalGameplayEventDescriptor(nodeType: string): GlobalGameplayEventDescriptor | undefined {
  return descriptorByNodeType.get(nodeType);
}

export const globalGameplayEventDescriptorForNodeType = globalGameplayEventDescriptor;

export function globalGameplayEventDescriptorForType(eventType: string): GlobalGameplayEventDescriptor | undefined {
  return descriptorByEventType.get(eventType as GlobalGameplayEventType);
}

function globalEventDefaultConfig(descriptor: GlobalGameplayEventDescriptor): Record<string, unknown> {
  const config: Record<string, unknown> = { label: descriptor.label, eventType: descriptor.eventType };
  for (const filter of descriptor.filters) config[filter.configKey] = null;
  return config;
}

export const GLOBAL_GAMEPLAY_EVENT_NODE_SPECS: readonly FlowPageNodeSpec[] = globalFlowEventDescriptors.map(
  (descriptor) => ({
    type: descriptor.nodeType,
    label: descriptor.label,
    hint: descriptor.hint,
    category: "event",
    defaultConfig: globalEventDefaultConfig(descriptor),
    ports: eventPorts(),
    requiredCapabilities: descriptor.requiredCapabilities,
  }),
);

export const GLOBAL_GAMEPLAY_EVENT_NODE_CATALOG = GLOBAL_GAMEPLAY_EVENT_NODE_SPECS;

export function globalGameplayEventNodeSpec(nodeType: string): FlowPageNodeSpec | undefined {
  return GLOBAL_GAMEPLAY_EVENT_NODE_SPECS.find((spec) => spec.type === nodeType);
}

/** Generic condition gate used by event rooted graphs. */
export const GLOBAL_GAMEPLAY_CONDITION_NODE_SPECS: readonly FlowPageNodeSpec[] = [
  {
    type: "condition.gate",
    label: "If / Else",
    hint: "Takes the Event and the Condition on the same Input; continues on the True or False branch.",
    category: "condition",
    defaultConfig: { label: "If / Else", condition: null },
    variableAccess: "condition",
    requiredCapabilities: ["flow", "story-state"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        multiple: true,
        acceptsCondition: true,
      },
      { id: "out", label: "True", direction: "output", kind: "execution", valueType: "flow", multiple: true },
      { id: "else", label: "False", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
] as const;

export const GLOBAL_GAMEPLAY_FLOW_NODE_SPECS: readonly FlowPageNodeSpec[] = [
  ...GLOBAL_GAMEPLAY_EVENT_NODE_SPECS,
  ...GLOBAL_GAMEPLAY_CONDITION_NODE_SPECS,
];

export interface GlobalGameplayEventConfigIssue {
  code: "event-type-mismatch" | "required-filter" | "invalid-filter" | "unsupported-filter";
  path: string;
  message: string;
}

const semanticKeyPattern = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;

function validSemanticKey(value: unknown): value is string {
  return typeof value === "string" && semanticKeyPattern.test(value);
}

function validFilterValue(filter: GameplayEventFilterSpec, value: unknown): boolean {
  if (filter.valueType === "integer") return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 64;
  if (filter.valueType === "block-interaction") return value === "right-click" || value === "left-click";
  if (filter.valueType === "string") return typeof value === "string" && /^[a-z0-9_.-]{1,64}$/.test(value);
  if (filter.valueType === "number") return typeof value === "number" && Number.isFinite(value);
  return validSemanticKey(value);
}

/** Detailed config diagnostics used by Flow Book capture and the editor. */
export function globalGameplayEventConfigIssues(
  nodeType: string,
  config: Record<string, unknown>,
): GlobalGameplayEventConfigIssue[] {
  const descriptor = globalGameplayEventDescriptor(nodeType);
  if (!descriptor) return [];
  const issues: GlobalGameplayEventConfigIssue[] = [];
  if (config.eventType !== descriptor.eventType)
    issues.push({ code: "event-type-mismatch", path: "eventType", message: "The event type does not match the node." });
  const supported = new Set(descriptor.filters.map((filter) => filter.configKey));
  for (const key of Object.keys(config)) {
    if (key === "label" || key === "eventType") continue;
    if (!supported.has(key))
      issues.push({
        code: "unsupported-filter",
        path: key,
        message: "This filter is not supported by the event type.",
      });
  }
  for (const filter of descriptor.filters) {
    const value = config[filter.configKey];
    if (value === undefined || value === null) {
      if (filter.required)
        issues.push({ code: "required-filter", path: filter.configKey, message: "Choose a filter for this event." });
      continue;
    }
    if (filter.configKey === "amount") {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        issues.push({
          code: "invalid-filter",
          path: filter.configKey,
          message: "The amount must state an operator and a value.",
        });
        continue;
      }
      const amount = value as Record<string, unknown>;
      if (
        !(filter.operators ?? []).includes(amount.operator as GameplayEventFilterOperator) ||
        !validFilterValue(filter, amount.value)
      )
        issues.push({
          code: "invalid-filter",
          path: filter.configKey,
          message: "The amount uses an invalid operator or value.",
        });
      if (Object.keys(amount).some((key) => key !== "operator" && key !== "value"))
        issues.push({
          code: "invalid-filter",
          path: filter.configKey,
          message: "The amount contains unsupported fields.",
        });
    } else if (!validFilterValue(filter, value)) {
      issues.push({
        code: "invalid-filter",
        path: filter.configKey,
        message: "The filter must be a valid semantic key.",
      });
    }
  }
  return issues;
}

/** Returns undefined for non-global nodes so the legacy Flow validator can delegate safely. */
export function validGlobalGameplayEventNodeConfig(
  nodeType: string,
  config: Record<string, unknown>,
): boolean | undefined {
  const descriptor = globalGameplayEventDescriptor(nodeType);
  if (!descriptor) return undefined;
  const label = config.label;
  if (typeof label !== "string" || label.trim().length === 0 || label.length > 160) return false;
  return globalGameplayEventConfigIssues(nodeType, config).length === 0;
}

export function normalizeGameplayEventOccurrence(
  occurrence: NormalizedGameplayEventOccurrence,
): NormalizedGameplayEventOccurrence {
  if (
    typeof occurrence.occurrenceId !== "string" ||
    occurrence.occurrenceId.length === 0 ||
    occurrence.occurrenceId.length > 256
  )
    throw new TypeError("Gameplay event occurrenceId must be a bounded non-empty string");
  const descriptor = globalGameplayEventDescriptorForType(occurrence.eventType);
  if (!descriptor) throw new TypeError("Unsupported gameplay event type");
  if (descriptor.playerAttribution === "required" && typeof occurrence.playerUuid !== "string")
    throw new TypeError("This gameplay event requires player attribution");
  if (
    occurrence.playerUuid !== null &&
    (typeof occurrence.playerUuid !== "string" || occurrence.playerUuid.length > 128)
  )
    throw new TypeError("Gameplay event playerUuid is invalid");
  if (
    occurrence.sourceCapability !== undefined &&
    (typeof occurrence.sourceCapability !== "string" ||
      occurrence.sourceCapability.length > 128 ||
      (occurrence.sourceCapability.length > 0 && !/^[a-z][a-z0-9_.:-]{0,127}$/.test(occurrence.sourceCapability)))
  )
    throw new TypeError("Gameplay event sourceCapability is invalid");
  if (
    occurrence.causationId !== undefined &&
    (typeof occurrence.causationId !== "string" || occurrence.causationId.length > 160)
  )
    throw new TypeError("Gameplay event causationId is invalid");
  const ports = new Map(descriptor.contextPorts.map((port) => [port.key, port]));
  const filters = new Map(descriptor.filters.map((filter) => [filter.key, filter]));
  const valueMatches = (valueType: FlowValueType, value: GameplayEventPrimitive): boolean => {
    if (value === null) return true;
    if (valueType === "integer") return Number.isSafeInteger(value);
    if (valueType === "block-interaction") return value === "right-click" || value === "left-click";
    if (
      ["block-key", "entity-type", "item-key", "npc-key", "region-key", "point-key", "variable-key"].includes(valueType)
    )
      return validSemanticKey(value);
    if (valueType === "player") return typeof value === "string" && value.length <= 128;
    if (valueType === "number") return typeof value === "number" && Number.isFinite(value);
    if (valueType === "boolean") return typeof value === "boolean";
    return typeof value === "string"
      ? value.length <= 256
      : (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean";
  };
  const bounded = (
    values: Readonly<Record<string, GameplayEventPrimitive>>,
    allowed: Map<string, { valueType: FlowValueType }>,
  ) => {
    const entries = Object.entries(values ?? {});
    if (entries.length > 32) throw new TypeError("Gameplay event context has too many fields");
    const result: Record<string, GameplayEventPrimitive> = {};
    for (const [key, value] of entries) {
      if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(key)) throw new TypeError("Gameplay event context key is invalid");
      const port = allowed.get(key);
      if (!port || !valueMatches(port.valueType, value)) throw new TypeError(`Gameplay event value is invalid: ${key}`);
      result[key] = value;
    }
    return Object.freeze(result);
  };
  const context = bounded(occurrence.context, ports);
  for (const port of descriptor.contextPorts) {
    if (port.required && (context[port.key] === undefined || context[port.key] === null))
      throw new TypeError(`Gameplay event context is missing: ${port.key}`);
  }
  return Object.freeze({
    occurrenceId: occurrence.occurrenceId,
    eventType: occurrence.eventType,
    playerUuid: occurrence.playerUuid,
    context,
    filterKeys: bounded(occurrence.filterKeys, filters),
    sourceCapability:
      occurrence.sourceCapability === undefined || occurrence.sourceCapability.length === 0
        ? DEFAULT_GAMEPLAY_EVENT_SOURCE_CAPABILITY
        : occurrence.sourceCapability,
    ...(occurrence.causationId === undefined ? {} : { causationId: occurrence.causationId }),
    ...(occurrence.occurredAt === undefined ? {} : { occurredAt: occurrence.occurredAt }),
  });
}

/** Runtime subscriber matching is deliberately restricted to descriptor filters. */
export function gameplayEventMatchesConfig(
  occurrence: NormalizedGameplayEventOccurrence,
  nodeType: string,
  config: Record<string, unknown>,
): boolean {
  const descriptor = globalGameplayEventDescriptor(nodeType);
  if (
    !descriptor ||
    occurrence.eventType !== descriptor.eventType ||
    !validGlobalGameplayEventNodeConfig(nodeType, config)
  )
    return false;
  for (const filter of descriptor.filters) {
    const expected = config[filter.configKey];
    if (expected === null || expected === undefined) continue;
    const actual = occurrence.filterKeys[filter.key];
    if (filter.configKey === "amount" && expected && typeof expected === "object") {
      const amount = expected as { operator?: GameplayEventFilterOperator; value?: unknown };
      if (typeof actual !== "number" || typeof amount.value !== "number") return false;
      if (
        (amount.operator === "eq" && actual !== amount.value) ||
        (amount.operator === "gte" && actual < amount.value) ||
        (amount.operator === "lte" && actual > amount.value)
      )
        return false;
    } else if (actual !== expected) return false;
  }
  return true;
}

export type GlobalGameplayFlowNodeSpec = FlowNodeSpec & FlowPageNodeSpec;
