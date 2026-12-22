import {
  projectQuestRewardChain,
  type ProjectedFlowQuest,
  type QuestFlowAuthoringProjection,
  type QuestReward,
} from "@apeyron-engineering/shared-types";

export interface GuidedQuestRewardAction {
  pageId: string;
  nodeId: string;
  key: string;
  order: number;
  reward: QuestReward;
}

export function projectGuidedQuestRewardActions(
  projection: Pick<QuestFlowAuthoringProjection, "pages">,
  quest: Pick<ProjectedFlowQuest, "pageId" | "nodeId">,
): GuidedQuestRewardAction[] {
  const page = projection.pages.find((candidate) => candidate.body.pageId === quest.pageId);
  if (!page) return [];
  const chain = projectQuestRewardChain(
    projection.pages.map((candidate) => candidate.body),
    quest.pageId,
    quest.nodeId,
  );
  return chain.nodeIds.flatMap((nodeId, order) => {
    const node = page.body.nodes.find((candidate) => candidate.id === nodeId);
    const reward = chain.rewards[order];
    const key = reward?.key;
    return node && reward && typeof key === "string" ? [{ pageId: quest.pageId, nodeId, key, order, reward }] : [];
  });
}

export function guidedRewardActionChainMatches(
  actions: readonly GuidedQuestRewardAction[],
  rewards: readonly QuestReward[],
): boolean {
  return (
    actions.length === rewards.length &&
    actions.every((action, index) => {
      const reward = rewards[index];
      return (
        reward !== undefined && action.key === reward.key && JSON.stringify(action.reward) === JSON.stringify(reward)
      );
    })
  );
}
