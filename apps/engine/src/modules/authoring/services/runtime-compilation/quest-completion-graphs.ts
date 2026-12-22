import { createHash } from "node:crypto";
import {
  canonicalJson,
  flowEdgeWaitSeconds,
  type QuestCompletionPlan,
  type StoryCondition,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import { extensionDigest, type ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import { compileStoryBranch } from "./story-branch-graphs.ts";
import { GameplayGraphInputs } from "./gameplay-graph-inputs.ts";

type Source = { node: string; port: string };
type Types = ReadonlyMap<string, { type: StoryVariableBody["type"] }>;
export interface QuestCompletionProgram {
  key: string;
  graph: ExtensionGraph;
  root: string;
  requiresOnline: boolean;
  /** Original authored identity for one effect receipt across converging execution paths. */
  actions: Record<string, string>;
}

/** Stable semantic identity, also used when freezing the Quest resource before graph qualification. */
export function questCompletionInvocation(plan: QuestCompletionPlan) {
  const needsPlayer = (value: unknown): boolean => {
    if (typeof value === "string") return /\{(?:player(?:\.name)?|world|x|y|z)}/.test(value);
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(needsPlayer);
    const object = value as Record<string, unknown>;
    if (
      (object.kind === "context" || object.kind === "event") &&
      ["player", "player.name", "world", "x", "y", "z"].includes(String(object.key))
    )
      return true;
    return Object.values(object).some(needsPlayer);
  };
  const requiresOnline =
    plan.nodes.some(
      (node) =>
        node.nodeType.startsWith("action.") &&
        node.nodeType !== "action.variable-set" &&
        !(node.nodeType === "action.command" && node.config.executeAs !== "player"),
    ) || plan.nodes.some((node) => needsPlayer(node.config) || needsPlayer(node.conditions));
  return {
    program: { key: `module:quest/${extensionDigest(plan.planId)}`, root: "called" },
    requiresOnline,
    actionNodes: plan.nodes.flatMap((node, index) => (node.nodeType.startsWith("action.") ? [`n${index}`] : [])),
  };
}

interface QuestActionContext {
  plan: QuestCompletionPlan;
  node: QuestCompletionPlan["nodes"][number];
  id: string;
  configuration: Record<string, unknown>;
  variables: Types;
  text(id: string, field: string, value: unknown, configuration: Record<string, unknown>): void;
  input(id: string, field: string, value: unknown, type: string, configuration: Record<string, unknown>): void;
  connect(from: Source, to: Source): void;
}

function questActionEntry({
  plan,
  node,
  id,
  configuration,
  variables,
  text,
  input,
  connect,
}: QuestActionContext): string {
  const config = node.config;
  let entry: string;
  switch (node.nodeType) {
    case "action.message":
      entry = "theatron:player.message";
      text(id, "message", config.message, configuration);
      break;
    case "action.command":
      entry = "theatron:player.command";
      text(id, "command", config.command, configuration);
      configuration.sender = config.executeAs !== "player" ? "console" : "player";
      break;
    case "action.variable-set": {
      const key = String(config.variableKey);
      if (!variables.has(key)) throw new Error(`Missing Quest variable: ${key}`);
      entry = "theatron:quest.write";
      configuration.quest = { kind: "theatron:quest", key: plan.questKey };
      configuration.actionKey = typeof config.key === "string" ? config.key : node.id;
      configuration.variable = { kind: "theatron:variable", key };
      const value = config.value as Record<string, unknown> | undefined;
      if (value && typeof value === "object" && value.kind === "story-variable") {
        if (!variables.has(String(value.variableKey)))
          throw new Error(`Missing Quest source variable: ${value.variableKey}`);
        configuration.source = { kind: "theatron:variable", key: value.variableKey };
      }
      break;
    }
    case "action.quest-reward-item":
    case "action.quest-reward-experience":
      entry = "theatron:quest.reward";
      configuration.quest = { kind: "theatron:quest", key: plan.questKey };
      configuration.reward = {
        kind: "theatron:quest-reward",
        key: `reward:${createHash("sha256")
          .update(canonicalJson([plan.questKey, typeof config.key === "string" ? config.key : node.id]))
          .digest("hex")}`,
      };
      break;
    case "action.player-give-item":
      entry = "theatron:player.give-item";
      input(id, "itemKey", config.itemKey, "string", configuration);
      input(id, "amount", config.amount, "integer", configuration);
      break;
    case "action.player-give-experience":
      entry = "theatron:player.give-experience";
      configuration.mode = config.mode;
      input(id, "amount", config.amount, "integer", configuration);
      break;
    case "action.player-effect":
      entry = "theatron:player.potion";
      input(id, "effectKey", config.effectKey, "string", configuration);
      configuration.particles = config.particles;
      input(id, "durationSeconds", config.durationSeconds, "integer", configuration);
      input(id, "amplifier", config.amplifier, "integer", configuration);
      break;
    case "action.player-sound":
      entry = "theatron:player.sound";
      input(id, "soundKey", config.soundKey, "string", configuration);
      input(id, "volume", config.volume, "decimal", configuration);
      input(id, "pitch", config.pitch, "decimal", configuration);
      break;
    case "action.player-teleport": {
      const destination = config.destination as Record<string, unknown>;
      if (destination.kind === "event-player") {
        entry = "theatron:player.teleport-location";
        connect({ node: "called", port: "origin" }, { node: id, port: "location" });
      } else {
        entry = "theatron:player.teleport-point";
        configuration.point = {
          kind: "theatron:world-point",
          key: destination.kind === "spawn" ? destination.spawnKey : destination.pointKey,
        };
      }
      break;
    }
    default:
      throw new Error(`Unsupported Quest action: ${node.nodeType}`);
  }
  return entry;
}

/** Compile the semantic Quest editor into the same typed entry graph used by installed extensions. */
export function compileQuestCompletionGraph(
  plan: QuestCompletionPlan,
  variables: Types,
  externals: Types,
): QuestCompletionProgram {
  const { requiresOnline } = questCompletionInvocation(plan);
  const graph: ExtensionGraph = {
    protocol: 1,
    scope: "player",
    nodes: [
      {
        id: "called",
        entryId: requiresOnline ? "theatron:quest.completion-called" : "theatron:quest.completion-server-called",
        revision: 1,
        configuration: {},
      },
    ],
    edges: [],
  };
  const actions: Record<string, string> = {};
  const ids = new Map(plan.nodes.map((node, i) => [node.id, `n${i}`]));
  const nodes = new Map(plan.nodes.map((node) => [node.id, node]));
  const context = new Map<string, Source>();
  for (const [port, aliases] of Object.entries({
    playerName: ["player", "player.name"],
    playerUuid: ["player_uuid", "player.uuid"],
    worldName: ["world"],
    x: ["x"],
    y: ["y"],
    z: ["z"],
    questKey: ["quest_key", "event.questKey"],
    completion: ["completion_occurrence"],
  }))
    for (const alias of aliases) context.set(alias, { node: "called", port });
  const add = (id: string, entryId: string, configuration: Record<string, unknown>) =>
    graph.nodes.push({ id, entryId, revision: 1, configuration });
  const connect = (from: Source, to: Source) => graph.edges.push({ from, to });
  const targets = new Map<string, Source>();
  const predicate = (id: string, visiting = new Set<string>()): StoryCondition => {
    if (visiting.has(id)) throw new Error("Cyclic Quest condition");
    const node = nodes.get(id);
    if (!node) throw new Error("Missing Quest condition");
    const next = new Set(visiting).add(id);
    if (node.nodeType === "condition.comparison") return node.config.condition as StoryCondition;
    const port = node.nodeType === "condition.not" ? "operand" : "conditions";
    const children = plan.edges
      .filter((edge) => edge.target === id && edge.targetPort === port)
      .map((edge) => predicate(edge.source, next));
    const [operand] = children;
    if (node.nodeType === "condition.not" && children.length === 1 && operand) return { op: "not", condition: operand };
    if ((node.nodeType === "condition.all" || node.nodeType === "condition.any") && children.length)
      return { op: node.nodeType === "condition.all" ? "and" : "or", conditions: children };
    throw new Error("Incomplete Quest condition");
  };
  const inputs = new GameplayGraphInputs(graph, variables, context, externals);
  const text = (id: string, field: string, value: unknown, configuration: Record<string, unknown>) =>
    inputs.text(id, field, value, configuration);
  const input = (id: string, field: string, value: unknown, type: string, configuration: Record<string, unknown>) =>
    inputs.value(id, field, value, type, configuration);
  for (const node of plan.nodes) {
    const id = ids.get(node.id)!;
    if (plan.entryPoints.some((root) => root.nodeId === node.id)) continue;
    if (node.nodeType === "condition.gate") continue;
    if (!node.nodeType.startsWith("action.")) continue;
    const configuration: Record<string, unknown> = {};
    const entry = questActionEntry({ plan, node, id, configuration, variables, text, input, connect });
    add(id, entry, configuration);
    actions[id] = node.id;
    const guards = plan.edges
      .filter((edge) => edge.target === node.id && edge.targetPort === "condition")
      .map((edge) => predicate(edge.source));
    const target = { node: id, port: "in" };
    targets.set(
      node.id,
      guards.length
        ? {
            node: compileStoryBranch(
              graph,
              { op: "and", conditions: guards },
              `${id}guard`,
              variables,
              externals,
              target,
              undefined,
            ),
            port: "in",
          }
        : target,
    );
  }
  const visiting = new Set<string>();
  let waitIndex = 0;
  const delayed = (edge: QuestCompletionPlan["edges"][number]): Source => {
    const target = targetFor(edge.target),
      seconds = flowEdgeWaitSeconds(edge);
    if (!seconds) return target;
    const id = `wait${waitIndex++}`;
    add(id, "theatron:gameplay.wait", { seconds });
    connect({ node: id, port: "out" }, target);
    return { node: id, port: "in" };
  };
  const targetFor = (original: string): Source => {
    const existing = targets.get(original);
    if (existing) return existing;
    const gate = nodes.get(original);
    if (!gate || gate.nodeType !== "condition.gate" || visiting.has(original))
      throw new Error("Invalid Quest execution target");
    visiting.add(original);
    const condition = gate.conditions?.condition ?? (gate.config.condition as StoryCondition);
    if (!condition) throw new Error("Missing compiled Quest gate");
    const exits = (port: string) =>
      plan.edges
        .filter((edge) => edge.source === original && edge.sourcePort === port && edge.targetPort === "in")
        .map(delayed);
    const first = compileStoryBranch(
      graph,
      condition,
      `${ids.get(original)}predicate`,
      variables,
      externals,
      exits("out"),
      exits("else"),
    );
    const target = { node: first, port: "in" };
    targets.set(original, target);
    visiting.delete(original);
    return target;
  };
  for (const edge of plan.edges) {
    if (
      edge.targetPort !== "in" ||
      !["completed", "out", "else"].includes(edge.sourcePort) ||
      nodes.get(edge.source)?.nodeType === "condition.gate"
    )
      continue;
    const root = plan.entryPoints.some((point) => point.nodeId === edge.source);
    connect(root ? { node: "called", port: "out" } : { node: ids.get(edge.source)!, port: "out" }, delayed(edge));
  }
  return { key: questCompletionInvocation(plan).program.key, graph, root: "called", requiresOnline, actions };
}
