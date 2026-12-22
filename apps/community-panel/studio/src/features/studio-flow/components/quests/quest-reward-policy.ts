import {
  questRewardValidationIssues,
  VANILLA_FLOW_ITEM_KEYS_SET,
  type QuestReward,
} from "@apeyron-engineering/shared-types";
import { MINECRAFT_ITEM_KEYS } from "@/config/minecraft/minecraft-items";

export type QuestRewardIssue = "missing-item" | "invalid-item" | "amount";

export { questRewardAmountRange } from "@apeyron-engineering/shared-types";

export function questRewardIssues(reward: QuestReward): QuestRewardIssue[] {
  const issues: QuestRewardIssue[] = [];
  if (reward.type === "item") {
    if (!reward.itemKey.trim()) issues.push("missing-item");
    else if (questRewardValidationIssues(reward).some((issue) => issue.path[0] === "itemKey"))
      issues.push("invalid-item");
  }
  if (!questRewardAmountValid(reward)) issues.push("amount");
  return issues;
}

export function questRewardAmountValid(reward: QuestReward): boolean {
  return !questRewardValidationIssues(reward).some((issue) => issue.path[0] === "amount");
}

export function questRewardReady(reward: QuestReward): boolean {
  return questRewardValidationIssues(reward).length === 0;
}

/** @public */
export const QUEST_REWARD_MINECRAFT_ITEMS = MINECRAFT_ITEM_KEYS.map((key) => `minecraft:${key}`).filter((key) =>
  VANILLA_FLOW_ITEM_KEYS_SET.has(key),
);
