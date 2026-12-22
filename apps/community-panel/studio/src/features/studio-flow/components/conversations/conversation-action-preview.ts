import { gestureCatalogEntry, type ConversationActionType } from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import type { FlowDestinationOption } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import type { ConversationActionsT } from "./conversation-action-catalog";

function registryLabel(t: ConversationActionsT, group: "effects" | "sounds", value: unknown): string {
  const key = String(value ?? "").replace(/^minecraft:/, "");
  if (!key) return t("notConfigured");
  const slug = key.replaceAll(".", "-");
  const known = `${group}.${slug}` as "effects.speed";
  return t.has(known) ? t(known) : key.replace(/[._]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function numeric(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

type ActionConfig = Record<string, unknown>;

function gesturePreview(t: ConversationActionsT, config: ActionConfig): string {
  const clip = gestureCatalogEntry(config.clipId);
  if (!clip) return t("preview.gestureNotConfigured");
  return config.mode === "loop"
    ? t("preview.gestureLoop", { label: clip.label, seconds: String(numeric(config.durationSeconds, 5)) })
    : t("preview.gestureOnce", { label: clip.label });
}

function variableValueLabel(t: ConversationActionsT, value: unknown): string {
  if (typeof value === "boolean") return value ? t("preview.yes") : t("preview.no");
  if (typeof value === "string" || typeof value === "number") return String(value);
  return t("preview.valueNotConfigured");
}

function variableSetPreview(
  t: ConversationActionsT,
  config: ActionConfig,
  resources: StoryAuthoringResource[],
): string {
  const resource = resources.find((resource) => resource.kind === "variable" && resource.key === config.variableKey);
  const name = resource?.label ?? String(config.variableKey ?? "");
  if (!name) return t("preview.chooseState");
  const value = config.value;
  if (config.operation === "add" && typeof value === "number") {
    return t(value < 0 ? "preview.variableSubtract" : "preview.variableAdd", {
      name,
      amount: String(Math.abs(value)),
    });
  }
  return t("preview.variableTo", { name, value: variableValueLabel(t, value) });
}

function giveItemPreview(t: ConversationActionsT, config: ActionConfig): string {
  const itemKey = String(config.itemKey ?? "").replace(/^minecraft:/, "");
  return itemKey
    ? t("preview.item", { amount: String(numeric(config.amount, 1)), item: minecraftItemName(itemKey) })
    : t("preview.itemNotConfigured");
}

function teleportPreview(t: ConversationActionsT, config: ActionConfig, destinations: FlowDestinationOption[]): string {
  const destination =
    config.destination && typeof config.destination === "object" ? (config.destination as Record<string, unknown>) : {};
  const kind = String(destination.kind ?? "event-player");
  if (kind === "event-player") return t("preview.teleportToPlayer");
  const key = String(kind === "spawn" ? (destination.spawnKey ?? "") : (destination.pointKey ?? ""));
  const label = destinations.find((option) => option.kind === kind && option.key === key)?.label;
  return t("preview.teleport", { destination: label ?? (key || t("preview.destinationNotConfigured")) });
}

function effectPreview(t: ConversationActionsT, config: ActionConfig): string {
  const level = numeric(config.amplifier, 0) + 1;
  return t("preview.effect", {
    effect: registryLabel(t, "effects", config.effectKey),
    level: toRoman(level),
    seconds: String(numeric(config.durationSeconds, 10)),
  });
}

function soundPreview(t: ConversationActionsT, config: ActionConfig): string {
  return t("preview.sound", {
    sound: registryLabel(t, "sounds", config.soundKey),
    volume: String(numeric(config.volume, 1)),
    pitch: String(numeric(config.pitch, 1)),
  });
}

export function conversationActionPreview(
  t: ConversationActionsT,
  actionType: ConversationActionType,
  config: ActionConfig,
  destinations: FlowDestinationOption[],
  resources: StoryAuthoringResource[] = [],
): string {
  switch (actionType) {
    case "action.npc-gesture":
      return gesturePreview(t, config);
    case "action.variable-set":
      return variableSetPreview(t, config, resources);
    case "action.player-give-item":
      return giveItemPreview(t, config);
    case "action.player-give-experience":
      return t(config.mode === "levels" ? "preview.xpLevels" : "preview.xpPoints", {
        amount: numeric(config.amount, 1),
      });
    case "action.player-teleport":
      return teleportPreview(t, config, destinations);
    case "action.player-effect":
      return effectPreview(t, config);
    default:
      return soundPreview(t, config);
  }
}

function toRoman(value: number): string {
  const numerals = ["I", "II", "III", "IV", "V", "VI"];
  return numerals[value - 1] ?? String(value);
}

export function conversationActionDetail(
  t: ConversationActionsT,
  actionType: ConversationActionType,
  config: Record<string, unknown>,
  resources: StoryAuthoringResource[] = [],
): string {
  if (actionType === "action.npc-gesture") return t("detail.gesture");
  if (actionType === "action.variable-set") {
    const resource = resources.find((resource) => resource.kind === "variable" && resource.key === config.variableKey);
    if (!resource) return config.variableKey ? t("detail.stateUnavailable") : t("notConfigured");
    return resource.scope === "server" ? t("detail.serverState") : t("detail.playerState");
  }
  if (actionType === "action.player-give-item" || actionType === "action.player-give-experience") {
    const policy = config.rewardPolicy as Record<string, unknown> | undefined;
    if (policy?.mode === "once-per-publication") return t("detail.oncePerPublication");
    if (policy?.mode === "cooldown-per-player") {
      const unit = String(policy.unit);
      return t("detail.cooldown", {
        duration: String(policy.duration),
        unit: t.has(`units.${unit}` as "units.seconds") ? t(`units.${unit}` as "units.seconds") : unit,
      });
    }
    return t("detail.everyRun");
  }
  if (actionType === "action.player-effect")
    return t(config.particles === false ? "detail.particlesHidden" : "detail.particlesVisible");
  if (actionType === "action.player-sound") return t("detail.sound");
  return t("detail.teleport");
}
