import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import type { GameplayGraphInputs } from "./gameplay-graph-inputs.ts";
import { type VariableTypes, type GraphSource } from "./gameplay-graph-inputs.ts";

/** The guided editor owns semantics; installed entries own execution. */
export function compileGameplayAction(
  graph: ExtensionGraph,
  inputs: GameplayGraphInputs,
  variables: VariableTypes,
  id: string,
  nodeType: string,
  config: Record<string, unknown>,
  ownerKey: string,
  location: () => GraphSource = () => ({ node: "called", port: "origin" }),
): void {
  const configuration: Record<string, unknown> = {};
  const text = (field: string, value: unknown, port = field) => inputs.text(id, field, value, configuration, port);
  const value = (field: string, raw: unknown, type: string, port = field) =>
    inputs.value(id, field, raw, type, configuration, port);
  const origin = (port: string) => graph.edges.push({ from: location(), to: { node: id, port } });
  const destination = (prefix: string, port: string): string => {
    const target = config.destination as Record<string, unknown>;
    if (target.kind === "event-player") {
      origin(port);
      return `${prefix}.${prefix === "theatron:npc" ? "teleport" : "teleport-location"}`;
    }
    if (target.kind !== "spawn" && target.kind !== "world-point") throw new Error("Unsupported gameplay destination");
    configuration.point = {
      kind: "theatron:world-point",
      key: target.kind === "spawn" ? target.spawnKey : target.pointKey,
    };
    return `${prefix}.teleport-point`;
  };
  let entry: string;
  switch (nodeType) {
    case "action.message":
      entry = "theatron:player.message";
      text("message", config.message, "text");
      break;
    case "action.command":
      entry = "theatron:player.command";
      text("command", config.command, "text");
      configuration.sender = config.executeAs === "player" ? "player" : "console";
      break;
    case "action.player-actionbar":
      entry = "theatron:player.actionbar";
      text("text", config.message ?? config.text);
      break;
    case "action.player-title":
      entry = "theatron:player.title";
      text("title", config.title ?? config.message);
      text("subtitle", config.subtitle ?? "");
      break;
    case "action.variable-set": {
      const key = String(config.variableKey),
        variable = variables.get(key);
      if (!variable) throw new Error(`Missing gameplay variable: ${key}`);
      const operation = config.operation ?? "set";
      if (operation !== "set" && !(operation === "add" && ["integer", "decimal"].includes(variable.type)))
        throw new Error("Unsupported variable operation");
      entry = `theatron:story.${variable.type}-${operation}`;
      configuration.variable = { kind: `theatron:variable.${variable.type}`, key };
      value("value", config.value, variable.type === "enum" ? "string" : variable.type);
      break;
    }
    case "action.player-give-item":
    case "action.player-take-item":
      entry = nodeType === "action.player-give-item" ? "theatron:player.give-item" : "theatron:player.take-item";
      value("itemKey", config.itemKey, "string");
      value("amount", config.amount ?? 1, "integer");
      break;
    case "action.player-give-experience":
      entry = "theatron:player.give-experience";
      configuration.mode = config.mode;
      value("amount", config.amount, "integer");
      break;
    case "action.player-effect":
      entry = "theatron:player.potion";
      value("effectKey", config.effectKey, "string");
      configuration.particles = config.particles;
      value("durationSeconds", config.durationSeconds, "integer");
      value("amplifier", config.amplifier, "integer");
      break;
    case "action.player-sound":
      entry = "theatron:player.sound";
      value("soundKey", config.soundKey, "string");
      value("volume", config.volume, "decimal");
      value("pitch", config.pitch, "decimal");
      break;
    case "action.player-teleport":
      entry = destination("theatron:player", "location");
      break;
    case "action.player-checkpoint":
      entry = "theatron:player.checkpoint";
      configuration.point = { kind: "theatron:world-point", key: config.pointKey };
      break;
    case "action.damage":
    case "action.heal":
      entry = `theatron:player.${nodeType.slice(7)}`;
      value("amount", config.amount ?? 1, "decimal");
      break;
    case "action.knockback":
    case "action.velocity":
      entry = "theatron:player.velocity";
      for (const axis of ["x", "y", "z"])
        value(axis, config[axis] ?? (axis === "y" && nodeType === "action.knockback" ? 0.4 : 0), "decimal");
      break;
    case "action.projectile":
      entry = "theatron:player.projectile";
      value("projectile", config.projectile ?? "arrow", "string");
      break;
    case "action.visual-lightning":
      entry = "theatron:world.visual-lightning";
      origin("location");
      break;
    case "action.particle":
      entry = "theatron:world.particles";
      origin("location");
      value("particle", config.particle ?? "FLAME", "string");
      value("count", config.count ?? 1, "integer");
      break;
    case "action.conversation":
      entry = "theatron:conversation.open";
      configuration.conversation = { kind: "theatron:conversation", key: config.conversationId };
      configuration.anchorKey = ownerKey;
      origin("location");
      graph.edges.push({ from: { node: "called", port: "ownerLabel" }, to: { node: id, port: "speaker" } });
      break;
    case "action.npc-presence":
      if (config.operation === "rename") {
        entry = "theatron:npc.rename";
        text("name", config.name);
      } else {
        entry = "theatron:npc.presence";
        configuration.operation = config.operation;
      }
      break;
    case "action.npc-movement":
      if (config.operation === "teleport") entry = destination("theatron:npc", "destination");
      else {
        entry = "theatron:npc.movement";
        configuration.operation = config.operation;
        value("stopDistance", config.stopDistance ?? 2, "decimal", "distance");
      }
      break;
    case "action.npc-animation":
      entry = "theatron:npc.animation";
      configuration.operation = config.operation;
      break;
    // A Presentation Action: the Gesture contract reports success once the intent is valid (ADR-0111).
    case "action.npc-gesture":
      entry = "theatron:gesture.play";
      configuration.clip = config.clipId;
      configuration.audience = config.audience;
      configuration.mode = config.mode;
      if (config.mode === "loop") value("durationSeconds", config.durationSeconds, "integer");
      break;
    case "action.npc-combat":
      entry = "theatron:npc.combat";
      configuration.operation = config.operation;
      value("chaseDistance", config.chaseDistance ?? 16, "decimal", "distance");
      break;
    default:
      throw new Error(`Unsupported gameplay action: ${nodeType}`);
  }
  if (nodeType.startsWith("action.npc-"))
    graph.edges.push({ from: { node: "called", port: "npc" }, to: { node: id, port: "npc" } });
  graph.nodes.push({ id, entryId: entry, revision: 1, configuration });
}
