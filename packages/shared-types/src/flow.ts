import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeSpec,
  extensionEntryNodeConfig,
  extensionEntryNodeConfigIssues,
  extensionEntryNodeRole,
  extensionEventPlayerAttribution,
} from "./flow-extension-node";
import type { ExtensionDataType } from "./extensions/types";
import { validateTypedPageGraph } from "./composition/typed-page-graph";
export {
  FLOW_BOOK_CANVAS_LIMITS,
  COMPOSITION_GRAPH_LIMITS,
  canConnectFlowPorts,
  FLOW_EDGE_WAIT_DEFAULT_SECONDS,
  FLOW_EDGE_WAIT_MAX_SECONDS,
  flowEdgeWaitSeconds,
  flowEdgeWaitIssue,
} from "./composition/graph-contract";
import { flowGateCondition } from "./quest-flow-conditions";
import { smartObjectiveType } from "./quest-objectives";
import { VANILLA_FLOW_EFFECT_KEYS_SET, VANILLA_FLOW_SOUND_KEYS_SET } from "./minecraft-flow-registries";
import { QUEST_FLOW_NODE_SPECS, validQuestFlowConfig } from "./quest-flow";
import {
  GESTURE_AUDIENCES,
  GESTURE_LOOP_SECONDS_MAX,
  GESTURE_LOOP_SECONDS_MIN,
  GESTURE_PLAYBACK_MODES,
  GESTURE_TALK_ID,
  gestureCatalogEntry,
  gestureNodeConfigForClip,
  type GestureNodeConfig,
} from "./gesture-catalog";
import { sha256 } from "@noble/hashes/sha2";
import { analyzeStoryCondition, isStrictStoryCondition } from "./story";
import { storyTextKeys } from "./story-text";
import {
  GLOBAL_GAMEPLAY_FLOW_NODE_SPECS,
  validGlobalGameplayEventNodeConfig,
  globalGameplayEventDescriptor,
} from "./global-gameplay-events";
import {
  flowTextReferenceIssues,
  flowTextReferences,
  flowValueRefIssues,
  isFlowValueRef,
  FLOW_VALUE_CONTEXT_KEYS,
  GLOBAL_FLOW_VALUE_CONTEXT_KEYS,
} from "./flow-values";
import { compareCodeUnits } from "./code-unit-order";
export {
  FLOW_QUEST_COMPLETION_RUNTIME_CAPABILITY,
  QUEST_ONE_SHOT_COMPLETION_RUNTIME_CAPABILITY,
  RUNTIME_MODULE_PLAN_CAPABILITIES,
} from "./flow-capabilities";

/** Stable authored reference: runtime provider ids (for example Citizens ids) never enter a flow. */
export type PopulationInhabitantRef = {
  kind: "population-inhabitant";
  regionKey: string;
  moduleId: string;
  inhabitantIndex: number;
};

const POPULATION_INHABITANT_RUNTIME_KEY_PREFIX = "theatron:pop:v1:";
const POPULATION_INHABITANT_HASH_BYTES = 20;
const UTF8 = new TextEncoder();

/**
 * Canonical provider-neutral owner key for one generated Population Inhabitant.
 *
 * Length-prefixing the UTF-8 fields keeps unusual authored module ids unambiguous. The first
 * 160 bits of SHA-256 keep the key within the runtime's 64-character budget without relying on
 * lossy sanitisation. Keep this wire algorithm mirrored by PopulationInhabitantOwnerKey in Java.
 */
export function populationInhabitantRuntimeKey(ref: PopulationInhabitantRef): string {
  if (!ref.regionKey) throw new TypeError("Population Inhabitant regionKey is required");
  if (!ref.moduleId) throw new TypeError("Population Inhabitant moduleId is required");
  if (!Number.isSafeInteger(ref.inhabitantIndex) || ref.inhabitantIndex < 0) {
    throw new TypeError("Population Inhabitant inhabitantIndex must be a non-negative safe integer");
  }
  const canonical = populationInhabitantAuthoringKey(ref);
  const digest = sha256(UTF8.encode(canonical));
  return (
    POPULATION_INHABITANT_RUNTIME_KEY_PREFIX +
    Array.from(digest.subarray(0, POPULATION_INHABITANT_HASH_BYTES), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    )
  );
}

/** Portable authoring key. Unlike the hashed runtime key, this may be stored in a draft. */
export function populationInhabitantAuthoringKey(ref: PopulationInhabitantRef): string {
  if (!ref.regionKey) throw new TypeError("Population Inhabitant regionKey is required");
  if (!ref.moduleId) throw new TypeError("Population Inhabitant moduleId is required");
  if (!Number.isSafeInteger(ref.inhabitantIndex) || ref.inhabitantIndex < 0) {
    throw new TypeError("Population Inhabitant inhabitantIndex must be a non-negative safe integer");
  }
  return [
    "population-inhabitant:v1",
    lengthPrefixed(ref.regionKey),
    lengthPrefixed(ref.moduleId),
    String(ref.inhabitantIndex),
  ].join("|");
}

function lengthPrefixed(value: string): string {
  return `${UTF8.encode(value).byteLength}:${value}`;
}

export type FlowNodeCategory = "event" | "condition" | "action" | "data";
export type FlowPortKind = "execution" | "condition" | "data";
export type FlowActionRecoveryClass = "durable-idempotent" | "durable-at-most-once" | "ephemeral";
export type FlowValueType =
  | "flow"
  | "player"
  // Composition graph values (ADR-0117/0118): an NPC, a Region or a Point, handed along
  // a port from the node that is it — never typed in or read from Story state. In the extension
  // standard they are the references `theatron:npc`, `theatron:region` and `theatron:world-point`.
  | "npc"
  | "region"
  | "point"
  | "interaction-context"
  | "string"
  | "boolean"
  | "number"
  | "integer"
  | "entity-type"
  | "block-key"
  | "block-interaction"
  | "item-key"
  | "npc-key"
  | "region-key"
  | "point-key"
  | "variable-key"
  | "story-value"
  | "any";
/** The placement flows: a Region's, a point's and a spawn's, each holding its scope's start nodes. */
export type FlowScope = "region" | "point" | "spawn";
/**
 * What a flow may hold and read: a placement flow's, by its scope, or an NPC
 * page's interaction. Node specs list the vocabularies that offer them; the compiler and the editor
 * read a flow's context keys and whether it may read External Values from it.
 */
export type FlowVocabulary = FlowScope | "npc-page";
export type FlowActionScope = FlowVocabulary | "global";
export type ScopedFlowActionGroup = "player" | "npc" | "dialog";

export const FLOW_EXECUTION_BUDGET = 256 as const;

export type RewardCooldownUnit = "seconds" | "minutes" | "hours" | "days";
export type RewardPolicy =
  | { mode: "always" }
  | { mode: "once-per-publication" }
  | { mode: "cooldown-per-player"; duration: number; unit: RewardCooldownUnit };
export type RuntimeRewardPolicy =
  | { mode: "always" }
  | { mode: "once-per-publication" }
  | { mode: "cooldown-per-player"; duration: number; unit: RewardCooldownUnit; durationSeconds: number };

export type PlayerTeleportDestination =
  { kind: "event-player" } | { kind: "world-point"; pointKey: string } | { kind: "spawn"; spawnKey: string };

export const SCOPED_PLAYER_ACTION_TYPES = [
  "action.variable-set",
  "action.player-give-item",
  "action.player-give-experience",
  "action.player-teleport",
  "action.player-effect",
  "action.player-sound",
] as const;

export type ScopedPlayerActionType = (typeof SCOPED_PLAYER_ACTION_TYPES)[number];
export interface ScopedPlayerActionConfigByType {
  "action.variable-set": {
    variableKey: string;
    operation: "set" | "add";
    value: boolean | number | string;
  };
  "action.player-give-item": { itemKey: string; amount: number; rewardPolicy: RewardPolicy };
  "action.player-give-experience": { mode: "points" | "levels"; amount: number; rewardPolicy: RewardPolicy };
  "action.player-teleport": { destination: PlayerTeleportDestination };
  "action.player-effect": { effectKey: string; amplifier: number; durationSeconds: number; particles: boolean };
  "action.player-sound": { soundKey: string; volume: number; pitch: number };
}

/**
 * Actions a Conversation may run: the Player Actions plus "NPC gesture", which plays on the
 * Conversation's speaker and is always private to its player (ADR-0111).
 */
export const CONVERSATION_ACTION_TYPES = [...SCOPED_PLAYER_ACTION_TYPES, "action.npc-gesture"] as const;
export type ConversationActionType = (typeof CONVERSATION_ACTION_TYPES)[number];
export interface ConversationActionConfigByType extends ScopedPlayerActionConfigByType {
  "action.npc-gesture": GestureNodeConfig;
}

export interface FlowPortSpec {
  id: string;
  label: string;
  direction: "input" | "output";
  kind: FlowPortKind;
  valueType: FlowValueType;
  /** The exact type of a reference or structure represented as any in the canvas. */
  extensionType?: ExtensionDataType;
  required?: boolean;
  multiple?: boolean;
  /** If true, a condition output may share this execution input (If / Else). */
  acceptsCondition?: boolean;
  /** Semantic context key when the port is supplied by a normalized Event. */
  contextKey?: string;
}

export interface FlowNodeSpec {
  type: string;
  label: string;
  hint: string;
  category: FlowNodeCategory;
  ports: FlowPortSpec[];
  /** Optional engine-owned catalog the dashboard resolves for a resource selector. */
  resourceInputs?: Array<{ configKey: string; resourceKind: "gui" | "conversation" | "command" }>;
  /** Which owner-scoped flow editors may offer this node. Omitted means legacy/global only. */
  scopes?: FlowActionScope[];
  /** Advanced nodes stay searchable but are visually separated from common actions. */
  advanced?: boolean;
  /** Operations this node may expose in scoped Flow UI/runtime. Omitted means no operation switch. */
  supportedOperations?: readonly string[];
  /** Author-facing subject grouping for scoped action pickers. */
  actionGroup?: ScopedFlowActionGroup;
  referenceInputs?: readonly FlowNodeReferenceInput[];
  /** Capabilities needed when this node belongs to an executable runtime graph. */
  requiredCapabilities?: readonly string[];
  /** Fixed engine-owned recovery semantics; never an author-configurable policy. */
  recoveryClass?: FlowActionRecoveryClass;
}

export interface FlowNodeReferenceInput {
  configKey: string;
  label: string;
  acceptsNodeTypes: readonly string[];
  required?: boolean;
  allowSelf?: boolean;
  /** Meaningful only beside its target: a copy that leaves the target behind drops the reference. */
  local?: boolean;
}

/** Typed node vocabulary admitted by the Flow Book. */
export interface FlowPageNodeSpec extends FlowNodeSpec {
  defaultConfig: Record<string, unknown>;
  variableAccess?: "condition" | "mutation";
}

export const FLOW_PAGE_NODE_SPECS: readonly FlowPageNodeSpec[] = [
  ...QUEST_FLOW_NODE_SPECS,
  ...GLOBAL_GAMEPLAY_FLOW_NODE_SPECS,
  {
    type: "action.message",
    label: "Send message",
    hint: "Sends a message to the player who triggered the Flow.",
    category: "action",
    defaultConfig: { label: "Send message", message: "" },
    scopes: ["global", "npc-page", "region", "point", "spawn"],
    actionGroup: "player",
    requiredCapabilities: ["player"],
    recoveryClass: "ephemeral",
    variableAccess: undefined,
    ports: [
      {
        id: "in",
        label: "Run",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Then", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  ...playerActionSpecs().map((spec) => ({ ...spec, defaultConfig: defaultActionConfig(spec.type) })),
  ...(
    [
      ["action.command", "Run command", "Runs a single local command as the Server or the Player."],
      ["action.player-actionbar", "Show action bar", "Shows an action bar to the player."],
      ["action.player-title", "Show title", "Shows a title to the player."],
      ["action.particle", "Spawn particles", "Spawns particles at a semantic position."],
      ["action.damage", "Deal damage", "Deals damage to the player or the target."],
      ["action.heal", "Heal", "Heals the player."],
      ["action.knockback", "Apply knockback", "Applies knockback to the player."],
      ["action.velocity", "Apply velocity", "Applies velocity to the player."],
      ["action.visual-lightning", "Visual lightning", "Strikes a visual lightning bolt."],
      ["action.projectile", "Launch projectile", "Launches a configured projectile."],
      ["action.player-take-item", "Remove item", "Removes items from the player's inventory."],
      ["action.player-checkpoint", "Set checkpoint", "Sets the player's checkpoint."],
      ["action.conversation", "Open dialogue", "Opens a dialogue created for this NPC."],
      ["action.npc-presence", "NPC presence", "Shows, hides or renames the configured NPC."],
      ["action.npc-movement", "NPC movement", "Moves or teleports the configured NPC."],
      ["action.npc-animation", "NPC pose", "Makes the configured NPC strike a vanilla pose, visible to everyone."],
      ["action.npc-gesture", "NPC gesture", "Makes the configured NPC perform a gesture from the catalog."],
      ["action.npc-combat", "NPC combat", "Sets the configured NPC's combat."],
    ] as const
  ).map(([type, label, hint]) => ({
    type,
    label,
    hint,
    category: "action" as const,
    defaultConfig: defaultActionConfig(type),
    scopes:
      type.startsWith("action.npc-") || type === "action.conversation"
        ? (["npc-page"] as FlowActionScope[])
        : type === "action.player-checkpoint"
          ? (["npc-page", "region", "point", "spawn"] as FlowActionScope[])
          : (["global", "npc-page", "region", "point", "spawn"] as FlowActionScope[]),
    actionGroup: type.startsWith("action.npc-")
      ? ("npc" as const)
      : type === "action.conversation"
        ? ("dialog" as const)
        : ("player" as const),
    requiredCapabilities:
      type === "action.command"
        ? ["command"]
        : type === "action.npc-gesture"
          ? ["npc", "gesture"]
          : type.startsWith("action.npc-") || type === "action.conversation"
            ? ["npc"]
            : ["player"],
    recoveryClass: [
      "action.command",
      "action.player-give-item",
      "action.player-give-experience",
      "action.player-teleport",
    ].includes(type)
      ? ("durable-at-most-once" as const)
      : ("ephemeral" as const),
    ports: type === "action.command" ? commandPorts() : actionPorts(),
    // The dialogue it opens is one of this server's components, so the node cannot leave the server.
    ...(type === "action.conversation"
      ? { resourceInputs: [{ configKey: "conversationId", resourceKind: "conversation" as const }] }
      : {}),
  })),
  {
    type: "action.variable-set",
    label: "Change story state",
    hint: "Sets a value or adds an amount after an Event.",
    category: "action",
    defaultConfig: { label: "Change story state", variableKey: null, operation: "set", value: false },
    variableAccess: "mutation",
    requiredCapabilities: ["story-state"],
    recoveryClass: "durable-idempotent",
    ports: [
      { id: "in", label: "Run", direction: "input", kind: "execution", valueType: "flow" },
      { id: "out", label: "Then", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
] as const;

function defaultActionConfig(type: string): Record<string, unknown> {
  if (type === "action.command") return { label: "Run command", command: "", executeAs: "server" };
  if (type === "action.message") return { label: "Send message", message: "" };
  if (type === "action.player-give-item")
    return { label: "Give item", itemKey: "minecraft:stone", amount: 1, rewardPolicy: { mode: "always" } };
  if (type === "action.player-give-experience")
    return { label: "Give experience", mode: "points", amount: 1, rewardPolicy: { mode: "always" } };
  if (type === "action.player-teleport") return { label: "Teleport player", destination: { kind: "event-player" } };
  if (type === "action.player-effect")
    return { label: "Apply effect", effectKey: "minecraft:speed", durationSeconds: 10, amplifier: 0, particles: true };
  if (type === "action.player-sound")
    return { label: "Play sound", soundKey: "minecraft:block.note_block.harp", volume: 1, pitch: 1 };
  if (type === "action.player-actionbar") return { label: "Show action bar", message: "" };
  if (type === "action.player-title") return { label: "Show title", title: "", subtitle: "" };
  if (type === "action.particle") return { label: "Spawn particles", particle: "FLAME", count: 1 };
  if (type === "action.damage") return { label: "Deal damage", amount: 1 };
  if (type === "action.heal") return { label: "Heal", amount: 1 };
  if (type === "action.knockback" || type === "action.velocity")
    return {
      label: type === "action.knockback" ? "Apply knockback" : "Apply velocity",
      x: 0,
      y: type === "action.knockback" ? 0.4 : 0,
      z: 0,
    };
  if (type === "action.projectile") return { label: "Launch projectile", projectile: "arrow" };
  if (type === "action.visual-lightning") return { label: "Visual lightning" };
  if (type === "action.player-checkpoint") return { label: "Set checkpoint", pointKey: "point:checkpoint" };
  if (type === "action.player-take-item") return { label: "Remove item", itemKey: "minecraft:stone", amount: 1 };
  if (type === "action.npc-presence") return { label: "NPC presence", operation: "show" };
  if (type === "action.npc-movement") return { label: "NPC movement", operation: "reach-player" };
  if (type === "action.npc-animation") return { label: "NPC pose", operation: "swing-main" };
  if (type === "action.npc-combat") return { label: "NPC combat", operation: "attack-player", chaseDistance: 32 };
  if (type === "action.npc-gesture") return { label: "NPC gesture", ...gestureNodeConfigForClip(GESTURE_TALK_ID) };
  return { label: type.replace(/^action\./, "") };
}

const FLOW_PAGE_NODE_SPEC_BY_TYPE = new Map(FLOW_PAGE_NODE_SPECS.map((spec) => [spec.type, spec]));

export function flowPageNodeSpec(nodeType: string): FlowPageNodeSpec | undefined {
  return FLOW_PAGE_NODE_SPEC_BY_TYPE.get(nodeType);
}

export function flowPageNodeSpecFor(node: Pick<FlowPageNode, "nodeType" | "config">): FlowPageNodeSpec | undefined {
  return node.nodeType === EXTENSION_ENTRY_NODE_TYPE
    ? extensionEntryNodeSpec(node.config)
    : flowPageNodeSpec(node.nodeType);
}

export function triggerPlayerAttribution(node: Pick<FlowPageNode, "nodeType" | "config">) {
  if (node.nodeType !== EXTENSION_ENTRY_NODE_TYPE)
    return globalGameplayEventDescriptor(node.nodeType)?.playerAttribution;
  const snapshot = extensionEntryNodeConfig(node.config);
  return snapshot && extensionEntryNodeRole(snapshot.ports) === "event"
    ? extensionEventPlayerAttribution(snapshot.scopes)
    : undefined;
}

export interface FlowPageNode {
  /** Authoring provenance only; excluded from runtime graphs and semantic condition identities. */
  authoringMetadata?: { expandedObjective: { questNodeId: string; objectiveNodeId: string } };
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  x: number;
  y: number;
}

export interface FlowPageEdge {
  /** Optional delay before following an execution edge; omitted means immediate. */
  waitSeconds?: number;
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

export interface FlowPageViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface FlowPageBody extends Record<string, unknown> {
  schemaVersion: 1;
  pageId: string;
  nodes: FlowPageNode[];
  edges: FlowPageEdge[];
  viewport: FlowPageViewport;
}

/** Data and condition dependencies do not carry the execution that started the page. */
export function isFlowPageExecutionEdge(edge: FlowPageEdge, source?: FlowPageNode, target?: FlowPageNode): boolean {
  if (!source || !target) return false;
  const sourcePort = edge.sourcePort ?? "out";
  const targetPort = edge.targetPort ?? "in";
  const sourceSpec = flowPageNodeSpecFor(source);
  const targetSpec = flowPageNodeSpecFor(target);
  const sourceExecution = sourceSpec
    ? sourceSpec.ports.some(
        (port) => port.id === sourcePort && port.direction === "output" && port.kind === "execution",
      )
    : sourcePort === "out";
  const targetExecution = targetSpec
    ? targetSpec.ports.some((port) => port.id === targetPort && port.direction === "input" && port.kind === "execution")
    : targetPort === "in";
  return sourceExecution && targetExecution;
}

export interface FlowPageGraphIssue {
  code:
    | "node-config-invalid"
    | "node-id-duplicate"
    | "edge-wait-invalid"
    | "edge-id-duplicate"
    | "edge-endpoint-missing"
    | "edge-ports-incompatible"
    | "port-multiplicity-exceeded"
    | "node-position-out-of-bounds"
    | "viewport-out-of-bounds"
    | "graph-limit-exceeded"
    | "graph-depth-exceeded"
    | "graph-cycle-detected"
    | "node-type-unknown";
  path: string;
  message: string;
}

/** Incomplete text is allowed only for local keystroke updates, never persisted validation. */
export function validateFlowPageGraph(
  page: FlowPageBody,
  options: { allowIncompleteText?: boolean } = {},
): FlowPageGraphIssue[] {
  return validateTypedPageGraph(page, {
    node: (type) => {
      if (type === EXTENSION_ENTRY_NODE_TYPE) return { configIssues: extensionEntryNodeConfigIssues };
      const spec = flowPageNodeSpec(type);
      return (
        spec && {
          configIssues: (config) =>
            validFlowPageNodeConfig(type, config, options.allowIncompleteText)
              ? []
              : [{ path: "", message: "The node configuration is not valid." }],
        }
      );
    },
    port: (type, id, direction, node) => {
      const port = flowPageNodeSpecFor(node)?.ports.find(
        (candidate) => candidate.id === id && candidate.direction === direction,
      );
      if (port) return port;
      // Removed with the saved condition-port conversion; the generic validator has no aliases.
      if (
        id === "condition" &&
        ((direction === "output" && type.startsWith("condition.")) ||
          (direction === "input" && type === "condition.gate"))
      )
        return { id, label: "Condition", direction, kind: "condition", valueType: "boolean" };
      return undefined;
    },
    validateReferences: (body, nodes, outgoing, issues) =>
      validatePageValueReferences(body, nodes, outgoing, issues, options.allowIncompleteText),
  });
}

export function validatePageValueReferences(
  page: FlowPageBody,
  nodes: Map<string, FlowPageNode>,
  outgoing: Map<string, Array<{ target: string; index: number }>>,
  issues: FlowPageGraphIssue[],
  allowIncompleteText = false,
): void {
  const incoming = new Map<string, string[]>();
  for (const [source, edges] of outgoing) {
    for (const edge of edges) {
      const pageEdge = page.edges[edge.index];
      if (pageEdge && isFlowPageExecutionEdge(pageEdge, nodes.get(source), nodes.get(edge.target)))
        incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), source]);
    }
  }
  const upstreamEventPaths = (
    nodeId: string,
  ): Array<{ keys: Map<string, FlowValueType>; playerGuaranteed: boolean }> => {
    const paths: Array<{ keys: Map<string, FlowValueType>; playerGuaranteed: boolean }> = [];
    const visit = (id: string, keys: Map<string, FlowValueType>, guaranteed: boolean, seen: Set<string>): void => {
      if (seen.has(id)) return;
      const nextSeen = new Set(seen).add(id);
      if (nodes.get(id)?.nodeType === "quest") {
        // Completion belongs to a persisted player occurrence, even when dispatched after restart.
        paths.push({ keys: new Map([...keys, ["questKey", "string"]]), playerGuaranteed: guaranteed });
        return;
      }
      const node = nodes.get(id);
      const descriptor = globalGameplayEventDescriptor(node?.nodeType ?? "");
      const attribution = node && triggerPlayerAttribution(node);
      if (descriptor || attribution) {
        const pathKeys = new Map(keys);
        descriptor?.contextPorts.forEach((port) => pathKeys.set(port.key, port.valueType));
        paths.push({ keys: pathKeys, playerGuaranteed: guaranteed && attribution === "required" });
        return;
      }
      const upstream = incoming.get(id) ?? [];
      if (upstream.length === 0) paths.push({ keys: new Map(keys), playerGuaranteed: false });
      for (const parent of upstream) visit(parent, keys, guaranteed, nextSeen);
    };
    const parents = incoming.get(nodeId) ?? [];
    for (const parent of parents) visit(parent, new Map(), true, new Set());
    return paths;
  };
  const eventKeysFor = (nodeId: string): Map<string, FlowValueType> => {
    const paths = upstreamEventPaths(nodeId);
    const [first] = paths;
    if (!first) return new Map();
    const keys = new Map(first.keys);
    for (const [key, type] of keys) {
      if (paths.some((path) => path.keys.get(key) !== type)) keys.delete(key);
    }
    return keys;
  };
  const playerGuaranteedFor = (nodeId: string): boolean => {
    const paths = upstreamEventPaths(nodeId);
    return paths.length > 0 && paths.every((path) => path.playerGuaranteed);
  };
  const inspect = (node: FlowPageNode, value: unknown, path: string, eventKeys: Map<string, FlowValueType>): void => {
    if (typeof value === "string" && path !== "label") {
      if (allowIncompleteText && flowActionTextFields(node.nodeType).includes(path)) return;
      if (
        !playerGuaranteedFor(node.id) &&
        flowTextReferences(value).some((ref) => ["player", "player.name", "player_uuid", "player.uuid"].includes(ref))
      ) {
        issues.push({
          code: "node-config-invalid",
          path: `nodes.${node.id}.config.${path}`,
          message: "The player reference needs an event that guarantees a player.",
        });
        return;
      }
      const textIssues = flowTextReferenceIssues(value, GLOBAL_FLOW_VALUE_CONTEXT_KEYS, [...eventKeys.keys()]);
      if (textIssues.length > 0 && value.includes("{")) {
        issues.push({
          code: "node-config-invalid",
          path: `nodes.${node.id}.config.${path}`,
          message: "The dynamic reference is not available in the upstream event.",
        });
      }
      return;
    }
    if (isFlowValueRef(value)) {
      const expected = flowActionConfigValueType(path, node.nodeType);
      if (
        value.kind === "context" &&
        ["player", "player.name", "player_uuid", "player.uuid"].includes(value.key) &&
        !playerGuaranteedFor(node.id)
      ) {
        issues.push({
          code: "node-config-invalid",
          path: `nodes.${node.id}.config.${path}`,
          message: "The player reference needs an event that guarantees a player.",
        });
        return;
      }
      if (
        flowValueRefIssues(
          value,
          expected,
          GLOBAL_FLOW_VALUE_CONTEXT_KEYS,
          [...eventKeys.keys()],
          Object.fromEntries(eventKeys),
        ).length > 0
      ) {
        issues.push({
          code: "node-config-invalid",
          path: `nodes.${node.id}.config.${path}`,
          message: "The dynamic reference is not available in the upstream event.",
        });
      }
      return;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>))
      inspect(node, child, path ? `${path}.${key}` : key, eventKeys);
  };
  for (const node of page.nodes) {
    if (!node.nodeType.startsWith("action.")) continue;
    const eventKeys = eventKeysFor(node.id);
    for (const [key, value] of Object.entries(node.config)) inspect(node, value, key, eventKeys);
  }
}

export function flowActionConfigValueType(path: string, nodeType?: string): FlowValueType {
  const [key = ""] = path.split(".", 1);
  if (["volume", "pitch", "x", "y", "z"].includes(key)) return "number";
  if (key === "amount")
    return ["action.player-give-item", "action.player-give-experience", "action.player-take-item"].includes(
      nodeType ?? "",
    )
      ? "integer"
      : "number";
  if (["count", "amplifier", "durationSeconds"].includes(key)) return "integer";
  if (["itemKey"].includes(key)) return "item-key";
  if (["effectKey", "soundKey", "particle"].includes(key)) return "string";
  if (key === "projectile") return "string";
  if (key === "pointKey") return "point-key";
  return "any";
}

/** Empty text is an editable draft. Executable actions still require text at publication. */
function actionTextIsValid(value: unknown): boolean {
  return value === "" || flowTextReferenceIssues(value).length === 0;
}

function draftActionTextIsBounded(value: unknown): boolean {
  return typeof value === "string" && value.length <= 4096;
}

export function flowActionTextFields(nodeType: string): string[] {
  if (nodeType === "action.command") return ["command"];
  if (nodeType === "action.player-title") return ["title", "subtitle"];
  if (nodeType === "action.message" || nodeType === "action.player-actionbar") return ["message"];
  return [];
}

type ValidActionText = (value: unknown) => boolean;
type ActionConfigValidator = (config: Record<string, unknown>, keys: string[], validText: ValidActionText) => boolean;

function boundedNumberOrRef(
  value: unknown,
  min: number,
  max: number,
  integer: boolean,
  refType: FlowValueType,
  refIssues: (value: unknown, expected: FlowValueType) => string[] = flowValueRefIssues,
): boolean {
  return boundedNumber(value, min, max, integer) || (isFlowValueRef(value) && refIssues(value, refType).length === 0);
}

function validItemKey(value: unknown): boolean {
  return (
    (typeof value === "string" && isNamespacedFlowKey(value)) ||
    (isFlowValueRef(value) && flowValueRefIssues(value, "item-key").length === 0)
  );
}

function validPlayerTextConfig(textKey: "title" | "message", allowed: readonly string[]): ActionConfigValidator {
  return (config, keys, validText) =>
    keys.every((key) => allowed.includes(key)) &&
    typeof config[textKey] === "string" &&
    validText(config[textKey]) &&
    (config.subtitle === undefined || validText(config.subtitle));
}

function validAllowedKeysConfig(allowed: readonly string[], valid: (config: Record<string, unknown>) => boolean) {
  return (config: Record<string, unknown>, keys: string[]) =>
    keys.every((key) => allowed.includes(key)) && valid(config);
}

const ACTION_CONFIG_VALIDATORS = new Map<string, ActionConfigValidator>([
  ["action.message", (config, keys, validText) => keys.join(",") === "label,message" && validText(config.message)],
  [
    "action.command",
    (config, keys, validText) =>
      keys.join(",") === "command,executeAs,label" &&
      (config.executeAs === "server" || config.executeAs === "player") &&
      validText(config.command),
  ],
  ["action.player-actionbar", validPlayerTextConfig("message", ["label", "message"])],
  ["action.player-title", validPlayerTextConfig("title", ["label", "title", "subtitle"])],
  [
    "action.player-give-item",
    (config, keys) =>
      keys.join(",") === "amount,itemKey,label,rewardPolicy" &&
      validItemKey(config.itemKey) &&
      boundedNumberOrRef(config.amount, 1, 64, true, "integer") &&
      rewardPolicyIsPlain(config.rewardPolicy),
  ],
  [
    "action.player-give-experience",
    (config, keys) =>
      keys.join(",") === "amount,label,mode,rewardPolicy" &&
      (config.mode === "points" || config.mode === "levels") &&
      boundedNumberOrRef(config.amount, 1, config.mode === "levels" ? 100 : 10_000, true, "integer") &&
      rewardPolicyIsPlain(config.rewardPolicy),
  ],
  [
    "action.player-effect",
    (config, keys) =>
      keys.includes("label") &&
      keys.includes("effectKey") &&
      keys.includes("durationSeconds") &&
      keys.includes("amplifier") &&
      keys.includes("particles") &&
      boundedNumberOrRef(config.amplifier, 0, 4, true, "integer") &&
      boundedNumberOrRef(config.durationSeconds, 1, 86_400, true, "integer"),
  ],
  [
    "action.player-sound",
    (config, keys) =>
      keys.includes("label") &&
      keys.includes("soundKey") &&
      keys.includes("volume") &&
      keys.includes("pitch") &&
      boundedNumberOrRef(config.volume, 0, 16, false, "number") &&
      boundedNumberOrRef(config.pitch, 0.5, 2, false, "number"),
  ],
  [
    "action.player-teleport",
    (config, keys) =>
      keys.join(",") === "destination,label" && !!config.destination && typeof config.destination === "object",
  ],
  [
    "action.conversation",
    (config, keys) => keys.join(",") === "conversationId,label" && typeof config.conversationId === "string",
  ],
  [
    "action.particle",
    validAllowedKeysConfig(
      ["label", "particle", "count"],
      (config) =>
        (config.particle === undefined || (typeof config.particle === "string" && config.particle.length <= 96)) &&
        (config.count === undefined || boundedNumberOrRef(config.count, 1, 4096, true, "integer")),
    ),
  ],
  [
    "action.visual-lightning",
    validAllowedKeysConfig(
      ["label", "pointKey"],
      (config) =>
        config.pointKey === undefined || (typeof config.pointKey === "string" && isNamespacedFlowKey(config.pointKey)),
    ),
  ],
  [
    "action.player-checkpoint",
    validAllowedKeysConfig(
      ["label", "pointKey"],
      (config) => typeof config.pointKey === "string" && isNamespacedFlowKey(config.pointKey),
    ),
  ],
  [
    "action.projectile",
    validAllowedKeysConfig(
      ["label", "projectile"],
      (config) =>
        config.projectile === undefined ||
        (typeof config.projectile === "string" && config.projectile.length <= 96) ||
        (isFlowValueRef(config.projectile) && flowValueRefIssues(config.projectile, "string").length === 0),
    ),
  ],
  [
    "action.player-take-item",
    validAllowedKeysConfig(
      ["label", "itemKey", "amount"],
      (config) =>
        validItemKey(config.itemKey) &&
        (config.amount === undefined || boundedNumberOrRef(config.amount, 1, 64, true, "integer")),
    ),
  ],
]);

const validAmountConfig = validAllowedKeysConfig(
  ["label", "amount"],
  (config) => config.amount === undefined || boundedNumberOrRef(config.amount, 0.001, 100_000, false, "number"),
);
ACTION_CONFIG_VALIDATORS.set("action.damage", validAmountConfig);
ACTION_CONFIG_VALIDATORS.set("action.heal", validAmountConfig);

const validVelocityConfig = validAllowedKeysConfig(["label", "x", "y", "z"], (config) =>
  ["x", "y", "z"].every(
    (key) => config[key] === undefined || boundedNumberOrRef(config[key], -100, 100, false, "number"),
  ),
);
ACTION_CONFIG_VALIDATORS.set("action.knockback", validVelocityConfig);
ACTION_CONFIG_VALIDATORS.set("action.velocity", validVelocityConfig);

function validMutationConfig(config: Record<string, unknown>, keys: string[]): boolean {
  return (
    keys.join(",") === "label,operation,value,variableKey" &&
    (config.variableKey === null ||
      (typeof config.variableKey === "string" && isNamespacedFlowKey(config.variableKey))) &&
    (config.operation === "set" || config.operation === "add") &&
    (typeof config.value === "boolean" ||
      (typeof config.value === "number" && Number.isFinite(config.value)) ||
      (typeof config.value === "string" && config.value.length <= 1000) ||
      isFlowValueRef(config.value))
  );
}

function validReferenceInputs(nodeType: string, config: Record<string, unknown>): boolean {
  const validId = (id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 128 && id.trim() === id;
  for (const input of flowPageNodeSpec(nodeType)?.referenceInputs ?? []) {
    const value = config[input.configKey];
    if (value !== undefined && value !== null && !validId(value)) return false;
  }
  return true;
}

/** One node's config against its type: the Flow Page validation, and a Flow node family's schema. */
export function validFlowPageNodeConfig(
  nodeType: string,
  config: Record<string, unknown>,
  allowIncompleteText = false,
): boolean {
  if (!validReferenceInputs(nodeType, config)) return false;
  const label = config.label;
  if (typeof label !== "string" || label.trim().length === 0 || label.length > 160) return false;
  if (nodeType.startsWith("action.npc-"))
    return npcActionConfigIssues(nodeType, config, allowIncompleteText).length === 0;
  const questConfig = validQuestFlowConfig(nodeType, config);
  if (questConfig !== undefined) return questConfig;
  const globalConfig = validGlobalGameplayEventNodeConfig(nodeType, config);
  if (globalConfig !== undefined) return globalConfig;
  const inputs = flowPageNodeSpec(nodeType)?.referenceInputs ?? [];
  const keys = Object.keys(config)
    .filter((key) => !inputs.some((input) => input.configKey === key))
    .sort(compareCodeUnits);
  const access = flowPageNodeSpec(nodeType)?.variableAccess;
  if (access === "condition") {
    if (keys.join(",") !== "condition,label") return false;
    if (config.condition === null) return true;
    return isStrictStoryCondition(config.condition);
  }
  if (access === "mutation") return validMutationConfig(config, keys);
  const validator = ACTION_CONFIG_VALIDATORS.get(nodeType);
  if (validator) return validator(config, keys, allowIncompleteText ? draftActionTextIsBounded : actionTextIsValid);
  return keys.join(",") === "label";
}

/** Registry-owned extraction shared by the catalog, deletion guard and Capture. */
export function extractFlowNodeVariableUsages(
  node: FlowPageNode,
): Array<{ variableKey: string; access: "read" | "write" }> {
  if (smartObjectiveType(node.nodeType)) {
    const variableKey = node.config.progressVariableKey ?? node.config.completionVariableKey;
    const display = storyTextKeys(node.config.display);
    return [
      ...(typeof variableKey === "string"
        ? [
            { variableKey, access: "read" as const },
            { variableKey, access: "write" as const },
          ]
        : []),
      ...[...display.variableKeys, ...display.externalKeys]
        .filter((key) => key !== variableKey)
        .map((key) => ({ variableKey: key, access: "read" as const })),
    ];
  }
  const access = flowPageNodeSpec(node.nodeType)?.variableAccess;
  if (access === "condition" && node.config.condition !== null && node.config.condition !== undefined) {
    try {
      const analysis = analyzeStoryCondition(node.config.condition);
      return [...new Set([...analysis.references, ...analysis.externalReferences])].map((variableKey) => ({
        variableKey,
        access: "read",
      }));
    } catch {
      return [];
    }
  }
  const writes =
    access === "mutation" && typeof node.config.variableKey === "string"
      ? [{ variableKey: node.config.variableKey, access: "write" as const }]
      : [];
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (isFlowValueRef(value) && value.kind === "story-variable") found.add(value.variableKey);
    if (typeof value === "string") {
      for (const token of flowTextReferences(value)) {
        const key = token.slice(token.indexOf(":") + 1);
        if (
          (token.startsWith("variable:") || token.startsWith("external:")) &&
          /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(key)
        ) {
          found.add(key);
        }
      }
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.values(value as Record<string, unknown>).forEach(visit);
    }
  };
  visit(node.config);
  return [...writes, ...[...found].map((variableKey) => ({ variableKey, access: "read" as const }))];
}

export interface ScopedFlowNode {
  id: string;
  nodeType: string;
  config: Record<string, unknown>;
  x: number;
  y: number;
  /** Start Nodes are entrypoints owned by the scope and cannot be deleted. */
  start?: boolean;
  deletable?: boolean;
}

export interface ScopedFlowEdge {
  id: string;
  source: string;
  target: string;
  sourcePort?: string;
  targetPort?: string;
  /** Optional execution delay; omitted means immediate. */
  waitSeconds?: number;
}

export interface ScopedFlow {
  schemaVersion: 1;
  nodes: ScopedFlowNode[];
  edges: ScopedFlowEdge[];
}

export type ScopedFlowDraftIssueCode =
  "start-node-missing" | "start-node-deletable" | "reachable-node-incomplete" | "reachable-node-invalid";

export interface ScopedFlowDraftIssue {
  code: ScopedFlowDraftIssueCode;
  nodeId: string;
  message: string;
}

/** An event's one output: the execution it starts. Scoped starts and an NPC page's triggers share it. */
export const EVENT_OUTPUT_PORTS: FlowPortSpec[] = [
  { id: "out", label: "Event", direction: "output", kind: "execution", valueType: "flow", multiple: true },
];

/** The operations each NPC action offers: the ones the runtime implements. */
export const NPC_ACTION_OPERATIONS = {
  "action.npc-presence": ["show", "hide", "rename"],
  "action.npc-movement": ["reach-player", "follow-player", "teleport", "stop"],
  "action.npc-animation": ["swing-main", "swing-offhand", "hurt-reaction", "crouch", "stand", "sleep", "wake", "jump"],
  "action.npc-combat": ["attack-player", "stop"],
} as const satisfies Record<string, readonly string[]>;

export const SCOPED_FLOW_START_NODES: Record<FlowScope, ScopedFlowNode[]> = {
  region: [
    {
      id: "start:region:enter",
      nodeType: "event.region-enter",
      config: { subject: "player" },
      x: 0,
      y: -140,
      start: true,
      deletable: false,
    },
    {
      id: "start:region:exit",
      nodeType: "event.region-exit",
      config: { subject: "player" },
      x: 0,
      y: 0,
      start: true,
      deletable: false,
    },
    {
      id: "start:region:inside",
      nodeType: "event.region-inside",
      config: { subject: "player", cooldownSeconds: 30 },
      x: 0,
      y: 140,
      start: true,
      deletable: false,
    },
  ],
  point: [
    {
      id: "start:point:proximity",
      nodeType: "event.point-proximity",
      config: { trigger: "proximity" },
      x: 0,
      y: 0,
      start: true,
      deletable: false,
    },
  ],
  spawn: [
    {
      id: "start:spawn:first-entry",
      nodeType: "event.spawn-first-entry",
      config: {},
      x: 0,
      y: -80,
      start: true,
      deletable: false,
    },
    {
      id: "start:spawn:respawn",
      nodeType: "event.spawn-respawn",
      config: {},
      x: 0,
      y: 80,
      start: true,
      deletable: false,
    },
  ],
};

const SCOPED_FLOW_EVENT_NODES: readonly FlowNodeSpec[] = [
  {
    type: "event.region-enter",
    label: "On enter",
    hint: "Fires when a player enters this region.",
    category: "event",
    scopes: ["region"],
    ports: EVENT_OUTPUT_PORTS,
  },
  {
    type: "event.region-exit",
    label: "On leave",
    hint: "Fires when a player leaves this region.",
    category: "event",
    scopes: ["region"],
    ports: EVENT_OUTPUT_PORTS,
  },
  {
    type: "event.region-inside",
    label: "While inside",
    hint: "Fires periodically while a player stays in the region.",
    category: "event",
    scopes: ["region"],
    ports: EVENT_OUTPUT_PORTS,
  },
  {
    type: "event.point-proximity",
    label: "Near the point",
    hint: "Fires when a player gets close to this point.",
    category: "event",
    scopes: ["point"],
    ports: EVENT_OUTPUT_PORTS,
  },
  {
    type: "event.spawn-first-entry",
    label: "First join",
    hint: "Fires the first time a player joins this publication.",
    category: "event",
    scopes: ["spawn"],
    ports: EVENT_OUTPUT_PORTS,
  },
  {
    type: "event.spawn-respawn",
    label: "Respawn",
    hint: "Fires when a player respawns.",
    category: "event",
    scopes: ["spawn"],
    ports: EVENT_OUTPUT_PORTS,
  },
] as const;

export const BUILTIN_FLOW_NODES: readonly FlowNodeSpec[] = [
  {
    type: "event.npc-interaction",
    label: "NPC interaction",
    hint: "Fires when a player interacts with the chosen NPC.",
    category: "event",
    ports: [
      { id: "in", label: "Input", direction: "input", kind: "execution", valueType: "flow", multiple: true },
      { id: "out", label: "Event", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.message",
    label: "Send message",
    hint: "Sends a message to the player who triggered the Flow.",
    category: "action",
    scopes: ["global", "npc-page", "region", "point", "spawn"],
    actionGroup: "player",
    requiredCapabilities: ["player"],
    recoveryClass: "ephemeral",
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "condition.comparison",
    label: "Condition",
    hint: "Compares a state and connects the result to the If / Else Input.",
    category: "condition",
    scopes: ["npc-page", "region", "point", "spawn"],
    requiredCapabilities: ["story-state"],
    ports: [
      { id: "out", label: "Condition", direction: "output", kind: "condition", valueType: "boolean", multiple: true },
    ],
  },
  {
    type: "condition.gate",
    label: "If / Else",
    hint: "Evaluates a condition and continues only on the True or False branch.",
    category: "condition",
    scopes: ["npc-page", "region", "point", "spawn"],
    requiredCapabilities: ["story-state", "flow:branching-v1"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
        acceptsCondition: true,
      },
      { id: "out", label: "True", direction: "output", kind: "execution", valueType: "flow", multiple: true },
      { id: "else", label: "False", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.variable-set",
    label: "Change story state",
    hint: "Saves a boolean value for the player who triggered the Flow.",
    category: "action",
    scopes: ["npc-page", "region", "point", "spawn"],
    requiredCapabilities: ["story-state"],
    recoveryClass: "durable-idempotent",
    ports: actionPorts(),
  },
  ...playerActionSpecs(),
  {
    type: "action.open-gui",
    label: "Open GUI",
    hint: "Opens a GUI created on this server for the player.",
    category: "action",
    resourceInputs: [{ configKey: "guiRef", resourceKind: "gui" }],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.conversation",
    label: "Open dialogue",
    hint: "Opens a dialogue created for this NPC.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "dialog",
    resourceInputs: [{ configKey: "conversationId", resourceKind: "conversation" }],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.command",
    label: "Run command",
    hint: "Runs a single local command as the Server or the Player.",
    category: "action",
    scopes: ["global", "npc-page", "region", "point", "spawn"],
    actionGroup: "player",
    resourceInputs: [{ configKey: "command", resourceKind: "command" }],
    requiredCapabilities: ["command"],
    recoveryClass: "durable-at-most-once",
    ports: commandPorts(),
  },
  {
    type: "action.npc-presence",
    label: "NPC presence",
    hint: "Shows, hides or renames the NPC in the publication.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "npc",
    supportedOperations: NPC_ACTION_OPERATIONS["action.npc-presence"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.npc-movement",
    label: "NPC movement",
    hint: "Moves, stops, makes follow or teleports the Flow's NPC.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "npc",
    supportedOperations: NPC_ACTION_OPERATIONS["action.npc-movement"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.npc-animation",
    label: "NPC pose",
    hint: "Makes the Flow's NPC strike a vanilla pose, visible to everyone without a resource pack.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "npc",
    supportedOperations: NPC_ACTION_OPERATIONS["action.npc-animation"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    // A Presentation Action (ADR-0111): it continues at once and never fails the branch.
    type: "action.npc-gesture",
    label: "NPC gesture",
    hint: "Makes the Flow's NPC perform an animated gesture from the catalog, visible with the resource pack.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "npc",
    requiredCapabilities: ["npc", "gesture"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.npc-combat",
    label: "NPC combat",
    hint: "Sets the target, attack or combat state of the Flow's NPC.",
    category: "action",
    scopes: ["npc-page"],
    actionGroup: "npc",
    supportedOperations: NPC_ACTION_OPERATIONS["action.npc-combat"],
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
  {
    type: "action.npc-world",
    label: "NPC world action",
    hint: "Makes the NPC perform a world action the server allows.",
    category: "action",
    ports: [
      {
        id: "in",
        label: "Input",
        direction: "input",
        kind: "execution",
        valueType: "flow",
        required: true,
        multiple: true,
      },
      { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
    ],
  },
] as const;

function actionPorts(): FlowPortSpec[] {
  return [
    {
      id: "in",
      label: "Input",
      direction: "input",
      kind: "execution",
      valueType: "flow",
      required: true,
      multiple: true,
    },
    { id: "out", label: "Output", direction: "output", kind: "execution", valueType: "flow", multiple: true },
  ];
}

function commandPorts(): FlowPortSpec[] {
  return [
    ...actionPorts(),
    { id: "error", label: "Error", direction: "output", kind: "execution", valueType: "flow", multiple: true },
  ];
}

function playerActionSpecs(): FlowNodeSpec[] {
  const scopes: FlowActionScope[] = ["global", "npc-page", "region", "point", "spawn"];
  return [
    {
      type: "action.player-give-item",
      label: "Give item",
      hint: "Gives a Minecraft or Theatron item to the player who triggered the Flow.",
      category: "action",
      scopes,
      actionGroup: "player",
      requiredCapabilities: ["player"],
      recoveryClass: "durable-at-most-once",
      ports: actionPorts(),
    },
    {
      type: "action.player-give-experience",
      label: "Give experience",
      hint: "Gives experience points or levels to the player who triggered the Flow.",
      category: "action",
      scopes,
      actionGroup: "player",
      requiredCapabilities: ["player"],
      recoveryClass: "durable-at-most-once",
      ports: actionPorts(),
    },
    {
      type: "action.player-teleport",
      label: "Teleport player",
      hint: "Teleports the event's player to a configured destination.",
      category: "action",
      scopes,
      actionGroup: "player",
      requiredCapabilities: ["player", "world"],
      recoveryClass: "durable-at-most-once",
      ports: actionPorts(),
    },
    {
      type: "action.player-effect",
      label: "Apply effect",
      hint: "Applies a Minecraft effect to the player who triggered the Flow only.",
      category: "action",
      scopes,
      actionGroup: "player",
      requiredCapabilities: ["effects", "player"],
      recoveryClass: "ephemeral",
      ports: actionPorts(),
    },
    {
      type: "action.player-sound",
      label: "Play sound",
      hint: "Plays a sound for the player who triggered the Flow only.",
      category: "action",
      scopes,
      actionGroup: "player",
      requiredCapabilities: ["player", "sound"],
      recoveryClass: "ephemeral",
      ports: actionPorts(),
    },
  ];
}

/**
 * The built-in nodes that list a vocabulary: a placement flow's starts and actions, or an NPC page's
 * actions without its triggers, which are the trigger table's. A flow's whole palette is
 * `flowVocabularySpecs`; this only builds it and `NPC_INTERACTION_SPECS`.
 */
export function flowNodeSpecsFor(vocabulary: FlowVocabulary): FlowNodeSpec[] {
  return [...SCOPED_FLOW_EVENT_NODES, ...BUILTIN_FLOW_NODES].filter(
    (node) => node.scopes?.includes(vocabulary) ?? false,
  );
}

/**
 * Whether a flow's conditions may read External Values: an NPC's interaction may, while placement
 * flows run on the hot paths of movement — in a Region, near a point, at a spawn.
 */
export function flowAllowsExternalValues(vocabulary: FlowVocabulary): boolean {
  return vocabulary === "npc-page";
}

/**
 * The context a flow's text and values may name: the player's and the world's, then
 * its owner — the NPC, the Region, or the point a point's or a spawn's flow runs at. The compiler
 * holds a flow to them, and the editor offers them as placeholders.
 */
export function flowContextKeys(vocabulary: FlowVocabulary): readonly string[] {
  const owner = vocabulary === "npc-page" ? "npc" : vocabulary === "region" ? "region" : "point";
  return [...GLOBAL_FLOW_VALUE_CONTEXT_KEYS, owner];
}

export function ensureScopedFlowStartNodes(scope: FlowScope, flow: ScopedFlow | null | undefined): ScopedFlow {
  const normalized = normalizeScopedFlow(scope, flow);
  const existing = normalized.nodes;
  const byId = new Map(existing.map((node) => [node.id, node]));
  const starts = SCOPED_FLOW_START_NODES[scope].map((start) => ({
    ...start,
    ...(byId.get(start.id) ?? {}),
    nodeType: start.nodeType,
    config: { ...start.config, ...(byId.get(start.id)?.config ?? {}) },
    start: true,
    deletable: false,
  }));
  const startIds = new Set(starts.map((node) => node.id));
  return {
    schemaVersion: 1,
    nodes: [...starts, ...existing.filter((node) => !startIds.has(node.id))],
    edges: normalized.edges,
  };
}

/**
 * Normalize a flow while preserving authored command actions. Region behaviours (`module:*` nodes)
 * stay first-class in a Region's flow; every other flow, an NPC's interaction included, drops them
 * with their edges.
 */
export function normalizeScopedFlow(vocabulary: FlowVocabulary, flow: ScopedFlow | null | undefined): ScopedFlow {
  const source = flow ?? { schemaVersion: 1, nodes: [], edges: [] };
  const removed = new Set(
    source.nodes
      .filter((node) => vocabulary !== "region" && node.nodeType.startsWith("module:"))
      .map((node) => node.id),
  );
  const nodes = source.nodes.filter((node) => !removed.has(node.id));
  const edges = source.edges.filter((edge) => !removed.has(edge.source) && !removed.has(edge.target));
  for (const [index, node] of nodes.entries()) {
    if (
      node.nodeType !== "condition.gate" ||
      node.config.condition === undefined ||
      edges.some((edge) => edge.target === node.id && edge.targetPort === "condition")
    )
      continue;
    let id = `${node.id}_predicate`;
    while (nodes.some((item) => item.id === id)) id += "_";
    let edgeId = `${id}_input`;
    while (edges.some((edge) => edge.id === edgeId)) edgeId += "_";
    nodes.push({
      id,
      nodeType: "condition.comparison",
      config: { condition: node.config.condition },
      x: node.x - 420,
      y: node.y - 180,
    });
    const config = { ...node.config };
    delete config.condition;
    nodes[index] = { ...node, config };
    edges.push({ id: edgeId, source: id, sourcePort: "out", target: node.id, targetPort: "in", waitSeconds: 0 });
  }
  return { schemaVersion: 1, nodes, edges };
}

export function reachableScopedFlowNodeIds(flow: ScopedFlow): Set<string> {
  const outgoing = new Map<string, string[]>();
  for (const edge of flow.edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const starts = flow.nodes.filter((node) => node.start || node.deletable === false).map((node) => node.id);
  const reachable = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const target of outgoing.get(id) ?? []) queue.push(target);
  }
  return reachable;
}

export function scopedFlowDraftIssues(flow: ScopedFlow): ScopedFlowDraftIssue[] {
  const issues: ScopedFlowDraftIssue[] = [];
  for (const [scope, starts] of Object.entries(SCOPED_FLOW_START_NODES) as Array<[FlowScope, ScopedFlowNode[]]>) {
    const hasScopedStart = flow.nodes.some((node) => starts.some((start) => start.id === node.id));
    if (!hasScopedStart) continue;
    for (const start of starts) {
      if (!flow.nodes.some((node) => node.id === start.id)) {
        issues.push({
          code: "start-node-missing",
          nodeId: start.id,
          message: `The ${scope} Flow is missing a Start Node.`,
        });
      }
    }
  }
  const reachable = reachableScopedFlowNodeIds(flow);
  for (const node of flow.nodes) {
    if ((node.start || node.deletable === false) && node.deletable !== false) {
      issues.push({ code: "start-node-deletable", nodeId: node.id, message: "A Start Node cannot be deletable." });
    }
    if (!reachable.has(node.id) || node.start || node.deletable === false) continue;
    const configIssues = scopedFlowNodeConfigIssues(resolveScopedFlowGate(flow, node));
    for (const configIssue of configIssues) {
      issues.push({
        code: configIssue.code === "required" ? "reachable-node-incomplete" : "reachable-node-invalid",
        nodeId: node.id,
        message: configIssue.message,
      });
    }
  }
  return issues;
}

export interface ScopedFlowNodeConfigIssue {
  code: "required" | "invalid" | "out-of-range";
  path: string;
  message: string;
}

interface ScopedConfigScope {
  textIssues: (value: unknown) => string[];
  refIssues: (value: unknown, expected: FlowValueType) => string[];
}

type ScopedConfigHandler = (
  config: Record<string, unknown>,
  scope: ScopedConfigScope,
  nodeType: string,
) => ScopedFlowNodeConfigIssue[];

function scopedIssue(
  code: ScopedFlowNodeConfigIssue["code"],
  path: string,
  message: string,
): ScopedFlowNodeConfigIssue[] {
  return [{ code, path, message }];
}

function scopedMessageIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (typeof config.message !== "string" || config.message.trim().length === 0)
    return scopedIssue("required", "message", "The message is required.");
  return scope.textIssues(config.message).length === 0
    ? []
    : scopedIssue("invalid", "message", "The message contains an invalid reference.");
}

function scopedCommandIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (typeof config.command !== "string" || config.command.trim().length === 0)
    return scopedIssue("required", "command", "The command is required.");
  if (scope.textIssues(config.command).length > 0) {
    return scopedIssue("invalid", "command", "The command contains invalid references or characters.");
  }
  if (config.executeAs !== "server" && config.executeAs !== "player")
    return scopedIssue("invalid", "executeAs", "Choose Server or Player.");
  return [];
}

function scopedPlayerTextIssues(
  config: Record<string, unknown>,
  scope: ScopedConfigScope,
  nodeType: string,
): ScopedFlowNodeConfigIssue[] {
  const key = nodeType === "action.player-title" ? "title" : "message";
  if (typeof config[key] !== "string" || scope.textIssues(config[key]).length > 0)
    return scopedIssue("required", key, "The action bar text is required and must be valid.");
  if (
    nodeType === "action.player-title" &&
    config.subtitle !== undefined &&
    (typeof config.subtitle !== "string" || (config.subtitle !== "" && scope.textIssues(config.subtitle).length > 0))
  )
    return scopedIssue("invalid", "subtitle", "The subtitle is not valid.");
  return [];
}

function scopedParticleIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (config.particle !== undefined && (typeof config.particle !== "string" || config.particle.length > 96))
    return scopedIssue("invalid", "particle", "The particle is not valid.");
  if (config.count !== undefined && !boundedNumberOrRef(config.count, 1, 4096, true, "integer", scope.refIssues))
    return scopedIssue("out-of-range", "count", "The particle count must be between 1 and 4096.");
  return [];
}

function scopedAmountIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (
    config.amount !== undefined &&
    !boundedNumberOrRef(config.amount, 0.001, 100_000, false, "number", scope.refIssues)
  )
    return scopedIssue("out-of-range", "amount", "The amount must be positive and finite.");
  return [];
}

function scopedVelocityIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  const valid = ["x", "y", "z"].every(
    (key) => config[key] === undefined || boundedNumberOrRef(config[key], -100, 100, false, "number", scope.refIssues),
  );
  return valid
    ? []
    : scopedIssue("out-of-range", "velocity", "The velocity components must be finite and between -100 and 100.");
}

function scopedTakeItemIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (!(
    (typeof config.itemKey === "string" && isNamespacedFlowKey(config.itemKey)) ||
    (isFlowValueRef(config.itemKey) && scope.refIssues(config.itemKey, "item-key").length === 0)
  ))
    return scopedIssue("required", "itemKey", "Select a valid item.");
  if (config.amount !== undefined && !boundedNumberOrRef(config.amount, 1, 64, true, "integer", scope.refIssues))
    return scopedIssue("out-of-range", "amount", "The amount must be an integer between 1 and 64.");
  return [];
}

function scopedConversationIssues(config: Record<string, unknown>): ScopedFlowNodeConfigIssue[] {
  return nonBlank(config.conversationId)
    ? []
    : scopedIssue("required", "conversationId", 'An "Open dialogue" Flow node does not reference any dialogue.');
}

function scopedConditionIssues(config: Record<string, unknown>): ScopedFlowNodeConfigIssue[] {
  if (config.condition === undefined) return scopedIssue("required", "condition", "The Story condition is required.");
  try {
    analyzeStoryCondition(config.condition);
    return [];
  } catch {
    return scopedIssue("invalid", "condition", "The Story condition is not valid or exceeds the limits.");
  }
}

function scopedVariableSetIssues(config: Record<string, unknown>): ScopedFlowNodeConfigIssue[] {
  if (!nonBlank(config.variableKey) || !isNamespacedFlowKey(config.variableKey)) {
    return scopedIssue("invalid", "variableKey", "Select a valid Variable.");
  }
  const operation = config.operation ?? "set";
  if (!["set", "add"].includes(String(operation))) {
    return scopedIssue("invalid", "operation", "The Variable operation is not supported.");
  }
  return ["boolean", "number", "string"].includes(typeof config.value) || isFlowValueRef(config.value)
    ? []
    : scopedIssue("required", "value", "The Variable value is required.");
}

function scopedGiveItemIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (!((typeof config.itemKey === "string" && config.itemKey.length <= 160) || isFlowValueRef(config.itemKey)))
    return scopedIssue("invalid", "itemKey", "Select a valid Minecraft or Theatron item.");
  if (
    isFlowValueRef(config.itemKey)
      ? scope.refIssues(config.itemKey, "item-key").length > 0
      : typeof config.itemKey !== "string" || !isNamespacedFlowKey(config.itemKey)
  )
    return scopedIssue("invalid", "itemKey", "The item key is not valid.");
  if (!boundedNumberOrRef(config.amount, 1, 64, true, "integer", scope.refIssues))
    return scopedIssue("out-of-range", "amount", "The amount must be an integer between 1 and 64.");
  return rewardPolicyIssues(config.rewardPolicy);
}

function scopedGiveExperienceIssues(
  config: Record<string, unknown>,
  scope: ScopedConfigScope,
): ScopedFlowNodeConfigIssue[] {
  if (config.mode !== "points" && config.mode !== "levels")
    return scopedIssue("invalid", "mode", "Choose points or levels.");
  const max = config.mode === "points" ? 10_000 : 100;
  if (!boundedNumberOrRef(config.amount, 1, max, true, "integer", scope.refIssues))
    return scopedIssue("out-of-range", "amount", `The amount must be an integer between 1 and ${max}.`);
  return rewardPolicyIssues(config.rewardPolicy);
}

function scopedEffectIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (typeof config.effectKey !== "string" || !VANILLA_FLOW_EFFECT_KEYS_SET.has(config.effectKey))
    return scopedIssue("invalid", "effectKey", "Select a valid Minecraft effect.");
  if (!boundedNumberOrRef(config.amplifier, 0, 4, true, "integer", scope.refIssues))
    return scopedIssue("out-of-range", "amplifier", "The effect level must be between I and V.");
  if (!boundedNumberOrRef(config.durationSeconds, 1, 86_400, true, "integer", scope.refIssues))
    return scopedIssue(
      "out-of-range",
      "durationSeconds",
      "The duration must be an integer between 1 and 86400 seconds.",
    );
  return typeof config.particles === "boolean"
    ? []
    : scopedIssue("required", "particles", "Particle visibility is required.");
}

function scopedSoundIssues(config: Record<string, unknown>, scope: ScopedConfigScope): ScopedFlowNodeConfigIssue[] {
  if (typeof config.soundKey !== "string" || !VANILLA_FLOW_SOUND_KEYS_SET.has(config.soundKey))
    return scopedIssue("invalid", "soundKey", "Select a valid Minecraft sound.");
  if (!boundedNumberOrRef(config.volume, 0, 16, false, "number", scope.refIssues))
    return scopedIssue("out-of-range", "volume", "The volume must be between 0 and 16.");
  return boundedNumberOrRef(config.pitch, 0.5, 2, false, "number", scope.refIssues)
    ? []
    : scopedIssue("out-of-range", "pitch", "The pitch must be between 0.5 and 2.");
}

const SCOPED_CONFIG_HANDLERS = new Map<string, ScopedConfigHandler>([
  ["action.message", scopedMessageIssues],
  ["action.command", scopedCommandIssues],
  ["action.player-actionbar", scopedPlayerTextIssues],
  ["action.player-title", scopedPlayerTextIssues],
  ["action.particle", scopedParticleIssues],
  ["action.damage", scopedAmountIssues],
  ["action.heal", scopedAmountIssues],
  ["action.knockback", scopedVelocityIssues],
  ["action.velocity", scopedVelocityIssues],
  ["action.player-take-item", scopedTakeItemIssues],
  ["action.conversation", scopedConversationIssues],
  ["condition.gate", scopedConditionIssues],
  ["condition.comparison", scopedConditionIssues],
  ["action.variable-set", scopedVariableSetIssues],
  ["action.player-give-item", scopedGiveItemIssues],
  ["action.player-give-experience", scopedGiveExperienceIssues],
  ["action.player-teleport", (config) => teleportDestinationIssues(config.destination)],
  ["action.player-effect", scopedEffectIssues],
  ["action.player-sound", scopedSoundIssues],
]);

export function scopedFlowNodeConfigIssues(
  node: ScopedFlowNode,
  availableContext: readonly string[] = FLOW_VALUE_CONTEXT_KEYS,
): ScopedFlowNodeConfigIssue[] {
  const config = node.config ?? {};
  const scope: ScopedConfigScope = {
    textIssues: (value) => flowTextReferenceIssues(value, availableContext, []),
    refIssues: (value, expected) => flowValueRefIssues(value, expected, availableContext, []),
  };
  const handler = SCOPED_CONFIG_HANDLERS.get(node.nodeType);
  if (handler) return handler(config, scope, node.nodeType);
  return node.nodeType.startsWith("action.npc-") ? npcActionConfigIssues(node.nodeType, config) : [];
}

const NPC_ACTION_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "action.npc-presence": ["operation", "name"],
  "action.npc-movement": ["operation", "destination", "stopDistance"],
  "action.npc-animation": ["operation"],
  "action.npc-combat": ["operation", "chaseDistance"],
  "action.npc-gesture": ["clipId", "audience", "mode", "durationSeconds"],
};

function npcDestinationIssues(destination: unknown): ScopedFlowNodeConfigIssue[] {
  if (!destination || typeof destination !== "object" || Array.isArray(destination))
    return scopedIssue("invalid", "destination", "Invalid destination.");
  const value = destination as Record<string, unknown>;
  const keys =
    value.kind === "event-player"
      ? ["kind"]
      : value.kind === "world-point"
        ? ["kind", "pointKey"]
        : value.kind === "spawn"
          ? ["kind", "spawnKey"]
          : [];
  if (
    !keys.length ||
    Object.keys(value).some((key) => !keys.includes(key)) ||
    keys.slice(1).some((key) => typeof value[key] !== "string" || !isNamespacedFlowKey(value[key]))
  )
    return scopedIssue("invalid", "destination", "Invalid destination.");
  return [];
}

function npcFieldIssues(config: Record<string, unknown>): ScopedFlowNodeConfigIssue[] {
  if (config.name !== undefined && (typeof config.name !== "string" || config.name.length > 64))
    return scopedIssue("invalid", "name", "The name can be at most 64 characters.");
  if (config.stopDistance !== undefined && !boundedNumberOrRef(config.stopDistance, 0, 128, false, "number"))
    return scopedIssue("out-of-range", "stopDistance", "The stop distance must be between 0 and 128 blocks.");
  if (config.chaseDistance !== undefined && !boundedNumber(config.chaseDistance, 4, 64, true))
    return scopedIssue("out-of-range", "chaseDistance", "The distance must be an integer between 4 and 64 blocks.");
  return config.destination === undefined ? [] : npcDestinationIssues(config.destination);
}

function npcGestureIssues(config: Record<string, unknown>): ScopedFlowNodeConfigIssue[] {
  if (!gestureCatalogEntry(config.clipId))
    return scopedIssue(
      nonBlank(config.clipId) ? "invalid" : "required",
      "clipId",
      "Choose a gesture from the catalog.",
    );
  if (!(GESTURE_AUDIENCES as readonly unknown[]).includes(config.audience))
    return scopedIssue(nonBlank(config.audience) ? "invalid" : "required", "audience", "Choose who sees the gesture.");
  if (!(GESTURE_PLAYBACK_MODES as readonly unknown[]).includes(config.mode))
    return scopedIssue(
      nonBlank(config.mode) ? "invalid" : "required",
      "mode",
      "Choose whether the gesture loops or plays once.",
    );
  return config.mode === "loop" &&
    !boundedNumber(config.durationSeconds, GESTURE_LOOP_SECONDS_MIN, GESTURE_LOOP_SECONDS_MAX, true)
    ? scopedIssue(
        "out-of-range",
        "durationSeconds",
        `The loop duration must be an integer between ${GESTURE_LOOP_SECONDS_MIN} and ${GESTURE_LOOP_SECONDS_MAX} seconds.`,
      )
    : [];
}

function npcOperationIssues(
  nodeType: string,
  config: Record<string, unknown>,
  allowIncomplete: boolean,
): ScopedFlowNodeConfigIssue[] {
  const operations = NPC_ACTION_OPERATIONS[nodeType as keyof typeof NPC_ACTION_OPERATIONS] as
    readonly string[] | undefined;
  if (operations && (typeof config.operation !== "string" || !operations.includes(config.operation))) {
    return scopedIssue(
      nonBlank(config.operation) ? "invalid" : "required",
      "operation",
      "Select a supported NPC operation.",
    );
  }
  if (
    nodeType === "action.npc-presence" &&
    config.operation === "rename" &&
    !(typeof config.name === "string" && config.name.length <= 64 && (allowIncomplete || nonBlank(config.name)))
  )
    return scopedIssue("required", "name", "The NPC's new name is required.");
  if (
    nodeType === "action.npc-combat" &&
    config.operation === "attack-player" &&
    !boundedNumber(config.chaseDistance, 4, 64, true)
  )
    return scopedIssue(
      "out-of-range",
      "chaseDistance",
      "The chase distance must be an integer between 4 and 64 blocks.",
    );
  if (nodeType === "action.npc-movement" && config.operation === "teleport")
    return teleportDestinationIssues(config.destination);
  return [];
}

/** One bounded NPC action grammar for page admission and runtime compilation. */
export function npcActionConfigIssues(
  nodeType: string,
  config: Record<string, unknown>,
  allowIncomplete = false,
): ScopedFlowNodeConfigIssue[] {
  const allowed = NPC_ACTION_FIELDS[nodeType];
  if (!allowed) return scopedIssue("invalid", "nodeType", "Unknown NPC action.");
  const unknown = Object.keys(config).find((key) => key !== "label" && !allowed.includes(key));
  if (unknown) return scopedIssue("invalid", unknown, "Field not supported for this NPC action.");
  const fieldIssues = npcFieldIssues(config);
  if (fieldIssues.length > 0) return fieldIssues;
  if (nodeType === "action.npc-gesture") return npcGestureIssues(config);
  if (allowIncomplete && config.operation === undefined) return [];
  return npcOperationIssues(nodeType, config, allowIncomplete);
}

function rewardPolicyIssues(value: unknown): ScopedFlowNodeConfigIssue[] {
  if (!value || typeof value !== "object") {
    return [{ code: "required", path: "rewardPolicy", message: "The reward policy is required." }];
  }
  const policy = value as Record<string, unknown>;
  if (policy.mode === "always" || policy.mode === "once-per-publication") {
    return "duration" in policy || "unit" in policy || "durationSeconds" in policy
      ? [{ code: "invalid", path: "rewardPolicy", message: "This reward policy does not take a duration." }]
      : [];
  }
  if (policy.mode !== "cooldown-per-player") {
    return [{ code: "invalid", path: "rewardPolicy.mode", message: "The reward policy is not supported." }];
  }
  if ("durationSeconds" in policy) {
    return [
      {
        code: "invalid",
        path: "rewardPolicy.durationSeconds",
        message: "The canonical seconds are computed at publication.",
      },
    ];
  }
  const seconds = rewardCooldownSeconds(policy);
  return seconds !== null && seconds >= 1 && seconds <= 2_592_000
    ? []
    : [
        {
          code: "out-of-range",
          path: "rewardPolicy.duration",
          message: "The reward cooldown must be an integer between 1 second and 30 days.",
        },
      ];
}

function rewardPolicyIsPlain(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const mode = (value as Record<string, unknown>).mode;
  if (mode === "always" || mode === "once-per-publication") return true;
  if (mode !== "cooldown-per-player") return false;
  const seconds = rewardCooldownSeconds(value);
  return seconds !== null && seconds <= 2_592_000;
}

const NAMESPACED_FLOW_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;
function isNamespacedFlowKey(value: string): boolean {
  return NAMESPACED_FLOW_KEY.test(value);
}

export function rewardCooldownSeconds(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const policy = value as Record<string, unknown>;
  if (policy.mode !== "cooldown-per-player" || !Number.isInteger(policy.duration) || (policy.duration as number) <= 0)
    return null;
  const multipliers: Record<RewardCooldownUnit, number> = { seconds: 1, minutes: 60, hours: 3_600, days: 86_400 };
  if (typeof policy.unit !== "string" || !(policy.unit in multipliers)) return null;
  return (policy.duration as number) * multipliers[policy.unit as RewardCooldownUnit];
}

export function canonicalRewardPolicy(value: unknown): RuntimeRewardPolicy | null {
  if (!value || typeof value !== "object") return null;
  const policy = value as Record<string, unknown>;
  if (policy.mode === "always" || policy.mode === "once-per-publication") return { mode: policy.mode };
  const durationSeconds = rewardCooldownSeconds(policy);
  if (policy.mode !== "cooldown-per-player" || durationSeconds === null) return null;
  return {
    mode: "cooldown-per-player",
    duration: policy.duration as number,
    unit: policy.unit as RewardCooldownUnit,
    durationSeconds,
  };
}

function teleportDestinationIssues(value: unknown): ScopedFlowNodeConfigIssue[] {
  if (!value || typeof value !== "object")
    return [{ code: "required", path: "destination", message: "The destination is required." }];
  const destination = value as Record<string, unknown>;
  if (destination.kind === "event-player") return [];
  if (destination.kind === "world-point")
    return nonBlank(destination.pointKey)
      ? []
      : [{ code: "required", path: "destination.pointKey", message: "Select a World Point." }];
  if (destination.kind === "spawn")
    return nonBlank(destination.spawnKey)
      ? []
      : [{ code: "required", path: "destination.spawnKey", message: "Select a Spawn." }];
  return [{ code: "invalid", path: "destination.kind", message: "The destination is not supported." }];
}

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function boundedNumber(value: unknown, min: number, max: number, integer: boolean): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (!integer || Number.isInteger(value)) &&
    value >= min &&
    value <= max
  );
}

/** Same predicate compiler as Global Flow. Runtime keeps the existing Story AST contract. */
export function resolveScopedFlowGate(flow: ScopedFlow, node: ScopedFlowNode): ScopedFlowNode {
  if (node.nodeType !== "condition.gate") return node;
  const page = {
    pageId: "scoped",
    nodes: flow.nodes,
    edges: flow.edges.map((edge) => ({
      ...edge,
      sourcePort: edge.sourcePort ?? "out",
      targetPort: edge.targetPort ?? "in",
    })),
  };
  const condition = flowGateCondition([page], page.pageId, node, []);
  return { ...node, config: { ...node.config, condition } };
}
