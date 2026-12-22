import {
  canonicalRewardPolicy,
  type ConversationActionNode,
  type RuntimeRewardPolicy,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";

export interface CompiledConversationAction {
  graph: ExtensionGraph;
  rewardPolicy?: RuntimeRewardPolicy;
}

/** Compiles the dedicated editor's semantic actions; Paper receives only standard entry bindings. */
export function compileConversationActionGraph(
  node: ConversationActionNode,
  variables: ReadonlyMap<string, StoryVariableBody>,
): CompiledConversationAction {
  const graph: ExtensionGraph = {
    protocol: 1,
    scope: "player",
    nodes: [{ id: "called", entryId: "theatron:logic.called", revision: 1, configuration: {} }],
    edges: [],
  };
  const action = (
    entryId: string,
    configuration: Record<string, unknown>,
    rewardPolicy?: RuntimeRewardPolicy,
  ): CompiledConversationAction => {
    graph.nodes.push({ id: "action", entryId, revision: 1, configuration });
    graph.edges.push({ from: { node: "called", port: "out" }, to: { node: "action", port: "in" } });
    return { graph, ...(rewardPolicy ? { rewardPolicy } : {}) };
  };
  switch (node.actionType) {
    case "action.variable-set": {
      const variable = variables.get(node.config.variableKey);
      if (!variable) throw new Error(`Missing Story variable: ${node.config.variableKey}`);
      const { type } = variable;
      if (node.config.operation === "add" && type !== "integer" && type !== "decimal")
        throw new Error("Only numeric variables support addition");
      return action(`theatron:story.${type}-${node.config.operation}`, {
        variable: { kind: `theatron:variable.${type}`, key: node.config.variableKey },
        value: type === "decimal" ? String(node.config.value) : node.config.value,
      });
    }
    case "action.player-give-item":
    case "action.player-give-experience": {
      const policy = canonicalRewardPolicy(node.config.rewardPolicy);
      if (!policy) throw new Error("Invalid reward policy");
      return node.actionType === "action.player-give-item"
        ? action("theatron:player.give-item", { itemKey: node.config.itemKey, amount: node.config.amount }, policy)
        : action("theatron:player.give-experience", { mode: node.config.mode, amount: node.config.amount }, policy);
    }
    case "action.player-effect":
      return action("theatron:player.potion", {
        effectKey: node.config.effectKey,
        durationSeconds: node.config.durationSeconds,
        amplifier: node.config.amplifier,
        particles: node.config.particles,
      });
    case "action.player-sound":
      return action("theatron:player.sound", {
        soundKey: node.config.soundKey,
        volume: String(node.config.volume),
        pitch: String(node.config.pitch),
      });
    case "action.player-teleport": {
      const destination = node.config.destination;
      // Dialogue actions currently take their event location at the action itself. Preserve that
      // meaning without issuing a redundant teleport to the player's current position.
      if (destination.kind === "event-player") return { graph };
      return action("theatron:player.teleport-point", {
        point: {
          kind: "theatron:world-point",
          key: destination.kind === "spawn" ? destination.spawnKey : destination.pointKey,
        },
      });
    }
    case "action.npc-gesture": {
      // The session speaker arrives from the Conversation's speaker start entry, the way an NPC
      // Flow receives its owner. A Conversation Gesture is always private to its player (ADR-0111).
      graph.nodes[0] = {
        id: "called",
        entryId: "theatron:conversation.speaker-called",
        revision: 1,
        configuration: {},
      };
      const compiled = action("theatron:gesture.play", {
        clip: node.config.clipId,
        audience: "private",
        mode: node.config.mode,
        ...(node.config.mode === "loop" ? { durationSeconds: node.config.durationSeconds } : {}),
      });
      graph.edges.push({ from: { node: "called", port: "npc" }, to: { node: "action", port: "npc" } });
      return compiled;
    }
  }
}

export interface ConversationActionProgram {
  key: string;
  label: string;
  graph: ExtensionGraph;
}
