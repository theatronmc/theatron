"use client";
import type { FlowPageNode, QuestReward } from "@apeyron-engineering/shared-types";
import {
  ExperienceRewardFields,
  ItemRewardFields,
} from "@/features/studio-flow/components/quests/quest-reward-inspector";

export function FlowQuestRewardFields({
  node,
  serverId,
  onChange,
}: Readonly<{
  node: FlowPageNode;
  serverId?: string;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const config = node.config;
  const update = (reward: QuestReward) =>
    onChange(
      reward.type === "item"
        ? { ...config, itemKey: reward.itemKey, amount: reward.amount }
        : { ...config, mode: reward.mode, amount: reward.amount },
    );
  if (node.nodeType === "action.quest-reward-item")
    return (
      <div data-reward-action-key={String(config.key)}>
        <ItemRewardFields
          serverId={serverId}
          reward={{
            key: String(config.key),
            type: "item",
            itemKey: String(config.itemKey ?? ""),
            amount: Number(config.amount),
          }}
          onChange={update}
        />
      </div>
    );
  if (node.nodeType === "action.quest-reward-experience")
    return (
      <div data-reward-action-key={String(config.key)}>
        <ExperienceRewardFields
          reward={{
            key: String(config.key),
            type: "experience",
            mode: config.mode === "levels" ? "levels" : "points",
            amount: Number(config.amount),
          }}
          onChange={update}
        />
      </div>
    );
  return null;
}
