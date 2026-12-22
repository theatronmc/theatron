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

type SummaryNode = Pick<FlowPageNode, "nodeType" | "config">;
type SummaryConfig = SummaryNode["config"];

const PROJECTILE_LABELS: Record<string, string> = {
  arrow: "Arrow",
  egg: "Egg",
  ender_pearl: "Ender pearl",
  snowball: "Snowball",
};

const EFFECT_LEVELS = ["I", "II", "III", "IV", "V"];
const EXAMPLE_BY_VALUE_TYPE: Partial<Record<string, string>> = { number: "1", boolean: "true" };

function amountLabel(config: SummaryConfig, t: FlowNodesT): string {
  return isFlowValueRef(config.amount) ? t("summary.dynamicValue") : String(config.amount ?? "?");
}

function itemLabel(config: SummaryConfig, t: FlowNodesT): string {
  if (typeof config.itemKey === "string" && config.itemKey.startsWith("minecraft:")) {
    return minecraftItemName(config.itemKey.slice(10));
  }
  return isFlowValueRef(config.itemKey) ? t("summary.itemFromEvent") : t("summary.serverItem");
}

function effectSummary(config: SummaryConfig, t: FlowNodesT): string {
  const level =
    typeof config.amplifier === "number" ? (EFFECT_LEVELS[config.amplifier] ?? "?") : t("summary.dynamicLevel");
  return `${effectLabelIt(String(config.effectKey ?? ""), t)} · ${level}`;
}

function directionSummary(config: SummaryConfig, t: FlowNodesT): string {
  const preset = flowDirectionPreset(config);
  return preset ? t(`directions.${preset.value}`) : t("customDirection");
}

function teleportSummary(config: SummaryConfig, t: FlowNodesT): string {
  const destination = config.destination as Record<string, unknown> | undefined;
  if (destination?.kind === "event-player") return t("summary.eventLocation");
  return destination?.pointKey || destination?.spawnKey
    ? t("summary.destinationSelected")
    : t("summary.setUpDestination");
}

function textSummary(config: SummaryConfig, t: FlowNodesT): string {
  return String(config.title || config.message || t("summary.setUpText")).replace(
    /\{[^{}]+\}/g,
    t("summary.valuePlaceholder"),
  );
}

function commandSummary(config: SummaryConfig, t: FlowNodesT): string {
  if (!config.command) return t("summary.setUpCommand");
  return t(config.executeAs === "player" ? "summary.commandAsPlayer" : "summary.commandAsServer");
}

function gestureSummary(config: SummaryConfig, t: FlowNodesT): string {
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

function actionNodeSummary(node: SummaryNode, t: FlowNodesT): string | undefined {
  const config = node.config;
  switch (node.nodeType) {
    case "action.player-give-item":
    case "action.player-take-item":
    case "action.quest-reward-item":
      return config.itemKey
        ? t("summary.itemQuantity", { amount: amountLabel(config, t), item: itemLabel(config, t) })
        : t("summary.setUpItem");
    case "action.player-give-experience":
    case "action.quest-reward-experience":
      return config.mode === "levels"
        ? t("summary.levels", { amount: amountLabel(config, t) })
        : t("summary.xpPoints", { amount: amountLabel(config, t) });
    case "action.damage":
    case "action.heal":
      return typeof config.amount === "number"
        ? t("summary.hearts", { hearts: String(config.amount / 2) })
        : t("summary.amountFromVariable");
    case "action.player-effect":
      return effectSummary(config, t);
    case "action.player-sound":
      return soundLabelIt(String(config.soundKey ?? ""));
    case "action.visual-lightning":
    case "action.particle":
      return t("summary.atEventLocation");
    case "action.knockback":
    case "action.velocity":
      return directionSummary(config, t);
    case "action.player-teleport":
      return teleportSummary(config, t);
    case "action.projectile":
      return PROJECTILE_LABELS[String(config.projectile).replace(/^minecraft:/, "")] ?? t("summary.setUpProjectile");
    case "action.message":
    case "action.player-actionbar":
    case "action.player-title":
      return textSummary(config, t);
    case "action.command":
      return commandSummary(config, t);
    case "action.variable-set":
      return config.variableKey ? t("summary.changesState") : t("summary.setUpState");
    case "action.npc-gesture":
      return gestureSummary(config, t);
    default:
      return undefined;
  }
}

function structuralNodeSummary(node: SummaryNode, t: FlowNodesT): string | undefined {
  const config = node.config;
  switch (node.nodeType) {
    case "quest":
      return String(config.title || t("summary.setUpQuestTitle"));
    case "condition.all":
      return t("summary.conditionAll");
    case "condition.any":
      return t("summary.conditionAny");
    case "condition.not":
      return t("summary.conditionNot");
    case "condition.gate":
      return t("summary.conditionGate");
    case "condition.comparison":
      return config.condition ? t("summary.conditionSet") : t("summary.setUpState");
    default:
      return node.nodeType.startsWith("objective.")
        ? String(config.display || config.name || t("summary.setUpObjective"))
        : undefined;
  }
}

function eventNodeSummary(node: SummaryNode, t: FlowNodesT): string | undefined {
  const event = globalGameplayEventDescriptor(node.nodeType);
  if (!event) return undefined;
  const config = node.config;
  if (config.blockKey) {
    return t("summary.block", { name: minecraftBlockName(String(config.blockKey).replace(/^minecraft:/, "")) });
  }
  if (config.itemKey) return t("summary.item", { item: itemLabel(config, t) });
  if (!event.filters.length) return t("summary.connectAction");
  const filters = event.filters.filter(
    (filter) => config[filter.configKey] !== null && config[filter.configKey] !== undefined,
  ).length;
  return filters ? t("summary.activeFilters", { count: filters }) : t("summary.noFilters");
}

export function flowNodeSummary(node: SummaryNode, t: FlowNodesT): string {
  return (
    actionNodeSummary(node, t) ??
    structuralNodeSummary(node, t) ??
    eventNodeSummary(node, t) ??
    t("summary.openToSetUp")
  );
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
      example: examples[port.key] ?? EXAMPLE_BY_VALUE_TYPE[port.valueType] ?? "text",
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
    const id = pending.pop();
    if (id === undefined || visited.has(id)) continue;
    visited.add(id);
    for (const edge of page.edges) {
      if (edge.target === id && isFlowPageExecutionEdge(edge, nodes.get(edge.source), nodes.get(id)))
        pending.push(edge.source);
    }
  }
  return visited;
}
