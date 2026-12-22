import { VANILLA_FLOW_ITEM_KEYS_SET } from "./minecraft-flow-registries";
import { STORY_CONDITION_LIMITS, type QuestReward } from "./story";
import { compareCodeUnits } from "./code-unit-order";

/** Namespace the engine allocates for every published custom item. */
export const CUSTOM_ITEM_NAMESPACE = "theatron";

export interface QuestRewardValidationIssue {
  path: Array<string | number>;
  message: string;
}
export function questRewardAmountRange<T extends { type: unknown; mode?: unknown }>(
  reward: T,
): { minimum: number; maximum: number } {
  return { minimum: 1, maximum: reward.type === "item" ? 64 : reward.mode === "levels" ? 100 : 10_000 };
}
/** One reward contract for normalized Quest runtime bodies and Flow compilation. */
export function questRewardValidationIssues(value: unknown): QuestRewardValidationIssue[] {
  const issue = (field: string, message: string): QuestRewardValidationIssue => ({
    path: field ? [field] : [],
    message,
  });
  if (!value || typeof value !== "object" || Array.isArray(value)) return [issue("", "The reward must be an object.")];
  const reward = value as Record<string, unknown>;
  const issues: QuestRewardValidationIssue[] = [];
  if (typeof reward.key !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(reward.key))
    issues.push(issue("key", "The reward needs a valid stable key."));
  const fields = reward.type === "item" ? ["amount", "itemKey", "key", "type"] : ["amount", "key", "mode", "type"];
  if (Object.keys(reward).sort(compareCodeUnits).join(",") !== fields.join(","))
    issues.push(issue("", "The reward has missing or unsupported fields."));
  if (reward.type !== "item" && reward.type !== "experience") issues.push(issue("type", "Reward type not supported."));
  if (reward.type === "item" && (typeof reward.itemKey !== "string" || !isSupportedItemKey(reward.itemKey)))
    issues.push(issue("itemKey", "Select a Minecraft item or a published custom item."));
  if (reward.type === "experience" && reward.mode !== "points" && reward.mode !== "levels")
    issues.push(issue("mode", "Choose experience points or levels."));
  const { maximum } = questRewardAmountRange({ type: reward.type, mode: reward.mode });
  if (!Number.isInteger(reward.amount) || Number(reward.amount) < 1 || Number(reward.amount) > maximum)
    issues.push(issue("amount", `The amount must be between 1 and ${maximum}.`));
  return issues;
}

/** A reward delivers a vanilla item or a published custom item, and custom items are always allocated in the engine namespace. */
function isSupportedItemKey(value: string): boolean {
  if (!/^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/.test(value)) return false;
  return value.startsWith(`${CUSTOM_ITEM_NAMESPACE}:`) || VANILLA_FLOW_ITEM_KEYS_SET.has(value);
}

export function questRewardBundleIssues(rewards: readonly unknown[]): QuestRewardValidationIssue[] {
  const issues = rewards.flatMap((reward, index) =>
    questRewardValidationIssues(reward).map((issue) => ({ ...issue, path: [index, ...issue.path] })),
  );
  if (rewards.length > STORY_CONDITION_LIMITS.dependencyFanOut)
    issues.push({ path: [], message: `A Quest can hold at most ${STORY_CONDITION_LIMITS.dependencyFanOut} rewards.` });
  const keys = new Set<string>();
  let experienceSeen = false;
  rewards.forEach((value, index) => {
    if (!value || typeof value !== "object") return;
    const reward = value as QuestReward;
    if (keys.has(reward.key)) issues.push({ path: [index, "key"], message: "Reward keys must be unique." });
    keys.add(reward.key);
    if (reward.type === "experience") {
      if (experienceSeen) issues.push({ path: [index], message: "A Quest can hold a single experience Reward." });
      experienceSeen = true;
    }
  });
  return issues;
}
