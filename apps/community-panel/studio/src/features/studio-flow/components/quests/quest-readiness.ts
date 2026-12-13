import type { useTranslations } from "next-intl";
import type { QuestDraft, QuestObjective, QuestReward } from "./quest-editor-model";
import { questRewardIssues } from "./quest-reward-policy";

/** Readiness is intentionally tolerant of incomplete drafts while an inspector is open. */
export type QuestReadinessObjective = Record<string, unknown> & Pick<
  QuestObjective,
  "type" | "name" | "display"
>;
export type QuestReadinessDraft = Pick<QuestDraft, "title" | "activation" | "completion"> & {
  objectives: QuestReadinessObjective[];
  rewards?: QuestReward[];
};

export type QuestReadinessT = ReturnType<typeof useTranslations<"QuestReadiness">>;

export type QuestReadiness = {
  ready: boolean;
  missing: string[];
};

export function questReadiness(draft: QuestReadinessDraft, t: QuestReadinessT): QuestReadiness {
  const missing: string[] = [];
  if (!draft.title.trim()) missing.push(t("name"));
  if (!draft.activation) missing.push(t("starts"));
  if (!draft.completion) missing.push(t("ends"));

  draft.objectives.forEach((objective, index) => {
    const objectiveName = objective.name.trim();
    const ref = { named: objectiveName ? "yes" : "no", name: objectiveName, n: String(index + 1) };

    if (!objectiveName) missing.push(t("obj_name", ref));
    if (!objective.display?.trim()) missing.push(t("obj_playerText", ref));

    if (objective.type === "condition" && !objective.completedWhen)
      missing.push(t("obj_completion", ref));
    if (objective.type === "kill-entity") {
      if (!String(objective.entityType ?? "").trim())
        missing.push(t("obj_entity", ref));
      if (!Number.isInteger(objective.target) || Number(objective.target) <= 0)
        missing.push(t("obj_amount", ref));
      if (!String(objective.progressVariableKey ?? "").trim())
        missing.push(t("obj_progress", ref));
    }
    if (objective.type === "interact-npc") {
      if (!String(objective.npcKey ?? "").trim())
        missing.push(t("obj_npc", ref));
      if (!String(objective.completionVariableKey ?? "").trim())
        missing.push(t("obj_completionState", ref));
    }
    if (objective.type === "reach-location") {
      const target = objective.target as { kind?: unknown; key?: unknown } | undefined;
      if (!target || (target.kind !== "region" && target.kind !== "poi") || !String(target.key ?? "").trim())
        missing.push(t("obj_location", ref));
      if (!String(objective.completionVariableKey ?? "").trim())
        missing.push(t("obj_completionState", ref));
    }
  });

  const rewards = draft.rewards ?? [];
  rewards.forEach((reward, index) => {
    const ref = { n: String(index + 1) };
    const issues = questRewardIssues(reward);
    if (reward.type === "item") {
      if (issues.includes("missing-item")) missing.push(t("reward_item", ref));
      if (issues.includes("invalid-item")) missing.push(t("reward_validItem", ref));
      if (issues.includes("amount")) missing.push(t("reward_amount", ref));
      return;
    }
    if (issues.includes("amount"))
      missing.push(t(reward.mode === "points" ? "reward_points" : "reward_levels", ref));
  });
  if (rewards.filter((reward) => reward.type === "experience").length > 1)
    missing.push(t("oneExperience"));
  if (new Set(rewards.map((reward) => reward.key)).size !== rewards.length)
    missing.push(t("uniqueKeys"));

  return { ready: missing.length === 0, missing };
}
