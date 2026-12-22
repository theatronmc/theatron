import {
  isFlowPageExecutionEdge,
  triggerPlayerAttribution,
  gestureCatalogEntry,
  globalGameplayEventDescriptor,
  isFlowValueRef,
  npcTrigger,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import { minecraftBlockName } from "@/config/minecraft/minecraft-blocks";
import { effectLabelIt, soundLabelIt } from "./flow-registry-labels";
import type { FlowEventValue } from "./flow-value-field";
export type FlowPlayerAvailability = "required" | "optional" | "unavailable";
import { flowDirectionPreset } from "./flow-direction-presets";
import { nodeFieldLabel, type FlowNodesT } from "./flow-node-text";

const ACTION_EDITORS = new Set([
  "action.message",
  "action.command",
  "action.player-actionbar",
  "action.player-title",
  "action.player-give-item",
  "action.player-take-item",
  "action.player-give-experience",
  "action.player-teleport",
  "action.player-effect",
  "action.player-sound",
  "action.particle",
  "action.damage",
  "action.heal",
  "action.knockback",
  "action.velocity",
  "action.visual-lightning",
  "action.projectile",
  "action.variable-set",
  "action.quest-reward-item",
  "action.quest-reward-experience",
  "action.npc-presence",
  "action.npc-movement",
  "action.npc-animation",
  "action.npc-combat",
  "action.npc-gesture",
  "action.conversation",
]);
const STRUCTURAL_EDITORS = new Set([
  "quest",
  "objective.generic",
  "objective.condition",
  "objective.kill-entity",
  "objective.interact-npc",
  "objective.reach-location",
  "condition.comparison",
  "condition.gate",
  "condition.all",
  "condition.any",
  "condition.not",
]);

export function hasFlowInspector(nodeType: string): boolean {
  const event = globalGameplayEventDescriptor(nodeType);
  if (event)
    return event.filters.every((filter) =>
      [
        "blockKey",
        "interaction",
        "entityType",
        "itemKey",
        "amount",
        "npcKey",
        "regionKey",
        "variableKey",
        "questKey",
        "objectiveKey",
      ].includes(filter.configKey),
    );
  return ACTION_EDITORS.has(nodeType) || STRUCTURAL_EDITORS.has(nodeType);
}

export function flowNodeSummary(node: Pick<FlowPageNode, "nodeType" | "config">, t: FlowNodesT): string {
  const config = node.config;
  const amount = isFlowValueRef(config.amount) ? t("summary.dynamicValue") : String(config.amount ?? "?");
  const item =
    typeof config.itemKey === "string" && config.itemKey.startsWith("minecraft:")
      ? minecraftItemName(config.itemKey.slice(10))
      : isFlowValueRef(config.itemKey)
        ? t("summary.itemFromEvent")
        : t("summary.serverItem");
  if (["action.player-give-item", "action.player-take-item", "action.quest-reward-item"].includes(node.nodeType))
    return config.itemKey ? t("summary.itemQuantity", { amount, item }) : t("summary.setUpItem");
  if (["action.player-give-experience", "action.quest-reward-experience"].includes(node.nodeType))
    return config.mode === "levels" ? t("summary.levels", { amount }) : t("summary.xpPoints", { amount });
  if (node.nodeType === "action.damage" || node.nodeType === "action.heal")
    return typeof config.amount === "number"
      ? t("summary.hearts", { hearts: String(config.amount / 2) })
      : t("summary.amountFromVariable");
  if (node.nodeType === "action.player-effect")
    return `${effectLabelIt(String(config.effectKey ?? ""), t)} · ${typeof config.amplifier === "number" ? (["I", "II", "III", "IV", "V"][config.amplifier] ?? "?") : t("summary.dynamicLevel")}`;
  if (node.nodeType === "action.player-sound") return soundLabelIt(String(config.soundKey ?? ""));
  if (node.nodeType === "action.visual-lightning" || node.nodeType === "action.particle")
    return t("summary.atEventLocation");
  if (node.nodeType === "action.knockback" || node.nodeType === "action.velocity") {
    const preset = flowDirectionPreset(config);
    return preset ? t(`directions.${preset.value}`) : t("customDirection");
  }
  if (node.nodeType === "action.player-teleport") {
    const destination = config.destination as Record<string, unknown> | undefined;
    return destination?.kind === "event-player"
      ? t("summary.eventLocation")
      : destination?.pointKey || destination?.spawnKey
        ? t("summary.destinationSelected")
        : t("summary.setUpDestination");
  }
  if (node.nodeType === "action.projectile")
    return (
      ({ arrow: "Arrow", egg: "Egg", ender_pearl: "Ender pearl", snowball: "Snowball" } as Record<string, string>)[
        String(config.projectile).replace(/^minecraft:/, "")
      ] ?? t("summary.setUpProjectile")
    );
  if (["action.message", "action.player-actionbar", "action.player-title"].includes(node.nodeType))
    return String(config.title || config.message || t("summary.setUpText")).replace(
      /\{[^{}]+\}/g,
      t("summary.valuePlaceholder"),
    );
  if (node.nodeType === "action.command")
    return config.command
      ? t(config.executeAs === "player" ? "summary.commandAsPlayer" : "summary.commandAsServer")
      : t("summary.setUpCommand");
  if (node.nodeType === "action.variable-set")
    return config.variableKey ? t("summary.changesState") : t("summary.setUpState");
  if (node.nodeType === "action.npc-gesture") {
    const clip = gestureCatalogEntry(config.clipId);
    if (!clip) return t("summary.setUpGesture");
    return t("summary.gestureLine", {
      clip: clip.label,
      audience: t(config.audience === "nearby" ? "summary.gestureNearby" : "summary.gestureOnlyPlayer"),
      playback:
        config.mode === "loop"
          ? t("summary.gestureLooping", { seconds: String(config.durationSeconds ?? "?") })
          : t("summary.gestureOnce"),
    });
  }
  if (node.nodeType === "quest") return String(config.title || t("summary.setUpQuestTitle"));
  if (node.nodeType.startsWith("objective."))
    return String(config.display || config.name || t("summary.setUpObjective"));
  if (node.nodeType === "condition.all") return t("summary.conditionAll");
  if (node.nodeType === "condition.any") return t("summary.conditionAny");
  if (node.nodeType === "condition.not") return t("summary.conditionNot");
  if (node.nodeType === "condition.gate") return t("summary.conditionGate");
  if (node.nodeType === "condition.comparison")
    return config.condition ? t("summary.conditionSet") : t("summary.setUpState");
  const event = globalGameplayEventDescriptor(node.nodeType);
  if (event) {
    if (config.blockKey)
      return t("summary.block", { name: minecraftBlockName(String(config.blockKey).replace(/^minecraft:/, "")) });
    if (config.itemKey) return t("summary.item", { item });
    const filters = event.filters.filter(
      (filter) => config[filter.configKey] !== null && config[filter.configKey] !== undefined,
    ).length;
    return event.filters.length
      ? filters
        ? t("summary.activeFilters", { count: filters })
        : t("summary.noFilters")
      : t("summary.connectAction");
  }
  return t("summary.openToSetUp");
}

/** Offer context values shared by every upstream event. */
export function flowEventValues(page: FlowPageBody, nodeId: string, t: FlowNodesT): FlowEventValue[] {
  const visited = upstreamNodeIds(page, nodeId);
  const events = page.nodes
    .filter((node) => visited.has(node.id))
    .flatMap((node) => {
      const descriptor = globalGameplayEventDescriptor(node.nodeType);
      return descriptor ? [descriptor] : [];
    });
  const labelKeys: Record<string, string> = {
    itemKey: "item",
    amount: "amount",
    entityType: "entity-type",
    blockKey: "block",
    questKey: "quest",
    objectiveKey: "objective",
    npcKey: "npc",
    regionKey: "region",
    variableKey: "variable",
    world: "world",
    x: "x-coordinate",
    y: "y-coordinate",
    z: "z-coordinate",
  };
  const examples: Record<string, string> = {
    itemKey: "minecraft:stone",
    amount: "1",
    entityType: "minecraft:zombie",
    blockKey: "minecraft:stone",
    npcKey: "npc:guard",
    regionKey: "region:piazza",
    variableKey: "story:flag",
    questKey: "quest:main",
    objectiveKey: "objective:goal",
    world: "world",
    x: "0",
    y: "64",
    z: "0",
  };
  const labelOf = (key: string, registryLabel: string) => {
    const catalogKey = `labels.${labelKeys[key] ?? ""}`;
    return labelKeys[key] && t.has(catalogKey as never) ? t(catalogKey as never) : nodeFieldLabel(t, registryLabel);
  };
  return (events[0]?.contextPorts ?? [])
    .filter(
      (port) =>
        port.key !== "player" &&
        events.every((event) =>
          event.contextPorts.some((candidate) => candidate.key === port.key && candidate.valueType === port.valueType),
        ),
    )
    .map((port) => ({
      key: port.key,
      label: labelOf(port.key, port.label),
      valueType: port.valueType,
      example:
        examples[port.key] ?? (port.valueType === "number" ? "1" : port.valueType === "boolean" ? "true" : "text"),
    }));
}

export function flowPlayerAvailability(page: FlowPageBody, nodeId: string): FlowPlayerAvailability {
  const upstream = upstreamNodeIds(page, nodeId);
  const events = page.nodes
    .filter((node) => upstream.has(node.id))
    .map(triggerPlayerAttribution)
    .filter((attribution) => attribution !== undefined);
  if (!events.length) return "required";
  if (events.every((event) => event === "required")) return "required";
  return events.some((event) => event !== "none") ? "optional" : "unavailable";
}

export function flowOwnerKeys(page: FlowPageBody, nodeId: string): string[] {
  const upstream = upstreamNodeIds(page, nodeId);
  return page.nodes.some((node) => upstream.has(node.id) && npcTrigger(node.nodeType)) ? ["npc"] : [];
}

export function upstreamNodeIds(page: FlowPageBody, nodeId: string): Set<string> {
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const pending = [nodeId];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of page.edges) {
      if (edge.target === id && isFlowPageExecutionEdge(edge, nodes.get(edge.source), nodes.get(id)))
        pending.push(edge.source);
    }
  }
  return visited;
}
