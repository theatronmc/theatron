import type {
  QuestExperienceReward as SharedQuestExperienceReward,
  QuestItemReward as SharedQuestItemReward,
  QuestReward as SharedQuestReward,
  StoryCondition,
} from "@apeyron-engineering/shared-types";

export type ObjectiveType =
  | "condition"
  | "kill-entity"
  | "interact-npc"
  | "reach-location";

export type ReachLocationTarget =
  | { kind: "region"; key: string }
  | { kind: "poi"; key: string };

export type QuestObjective = Record<string, unknown> & {
  key: string;
  publicAlias: string;
  type: ObjectiveType;
  name: string;
  display?: string;
  visibleWhen?: StoryCondition;
};

export type QuestItemReward = SharedQuestItemReward;
export type QuestExperienceReward = SharedQuestExperienceReward;
export type QuestReward = SharedQuestReward;

export type QuestDraft = {
  objectiveMode?: "any-order" | "sequential";
  title: string;
  publicAlias: string;
  completionDisplay?: string;
  activation?: StoryCondition;
  completion?: StoryCondition;
  objectives: QuestObjective[];
  /** The editor accepts an omitted reward list and normalizes it to an empty list. */
  rewards?: QuestReward[];
};

export function normalizeQuestCompletionDisplay(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

export function normalizeQuestDraft(draft: QuestDraft): QuestDraft {
  return { ...draft, rewards: Array.isArray(draft.rewards) ? draft.rewards : [] };
}

/** A temporary inspector edit that is isolated from the Quest-wide browser draft. */
export type QuestInspectorSession =
  | {
    kind: "condition";
    field: "activation" | "completion";
    mode: "edit" | "append";
    index?: number;
    initial?: StoryCondition;
    draft?: StoryCondition;
  }
  | {
    kind: "objective";
    index: number | null;
    initial: QuestObjective | null;
    draft: QuestObjective;
  }
  | {
    kind: "reward";
    index: number | null;
    initial: QuestReward | null;
    draft: QuestReward;
  };

export function blankObjective(type: ObjectiveType): QuestObjective {
  return {
    key: `draft:${crypto.randomUUID()}`,
    publicAlias: "",
    type,
    name: "",
  };
}

export function blankReward(type: "item"): QuestItemReward;
export function blankReward(type: "experience"): QuestExperienceReward;
export function blankReward(type: QuestReward["type"]): QuestReward {
  const key = `reward:${crypto.randomUUID()}`;
  return type === "item"
    ? { key, type, itemKey: "", amount: 1 }
    : { key, type, mode: "points", amount: 1 };
}

export function openRewardSession(
  index: number | null,
  reward: QuestReward,
): Extract<QuestInspectorSession, { kind: "reward" }> {
  return {
    kind: "reward",
    index,
    initial: index === null ? null : structuredClone(reward),
    draft: structuredClone(reward),
  };
}

export function moveReward(quest: QuestDraft, index: number, offset: number): QuestDraft {
  const rewards = [...(quest.rewards ?? [])];
  const destination = index + offset;
  if (index < 0 || index >= rewards.length || destination < 0 || destination >= rewards.length)
    return quest;
  const [reward] = rewards.splice(index, 1);
  rewards.splice(destination, 0, reward!);
  return { ...quest, rewards };
}

export function removeReward(quest: QuestDraft, index: number): QuestDraft {
  const rewards = quest.rewards ?? [];
  if (index < 0 || index >= rewards.length) return quest;
  return { ...quest, rewards: rewards.filter((_, rewardIndex) => rewardIndex !== index) };
}

export function openConditionSession(
  quest: QuestDraft,
  field: "activation" | "completion",
  options: { mode?: "edit" | "append"; index?: number } = {},
): Extract<QuestInspectorSession, { kind: "condition" }> {
  const mode = options.mode ?? "edit";
  const selected = options.index === undefined
    ? quest[field]
    : questConditionItems(quest[field])[options.index];
  return {
    kind: "condition",
    field,
    mode,
    index: options.index,
    initial: mode === "edit" ? structuredClone(selected) : undefined,
    draft: mode === "edit" ? structuredClone(selected) : undefined,
  };
}

export function questConditionItems(condition?: StoryCondition): StoryCondition[] {
  if (!condition) return [];
  return condition.op === "and" ? condition.conditions : [condition];
}

export function openObjectiveSession(
  index: number | null,
  objective: QuestObjective,
): Extract<QuestInspectorSession, { kind: "objective" }> {
  return {
    kind: "objective",
    index,
    initial: index === null ? null : structuredClone(objective),
    draft: structuredClone(objective),
  };
}

export function inspectorSessionDirty(session: QuestInspectorSession): boolean {
  return JSON.stringify(session.initial) !== JSON.stringify(session.draft);
}

/** Applies only an explicitly confirmed inspector draft and always returns fresh object graphs. */
export function applyInspectorSession(
  quest: QuestDraft,
  session: QuestInspectorSession,
): QuestDraft {
  if (session.kind === "condition") {
    if (session.mode === "append") {
      if (!session.draft) return quest;
      const current = quest[session.field];
      const next = current?.op === "and"
        ? { ...current, conditions: [...current.conditions, structuredClone(session.draft)] }
        : current
          ? { op: "and" as const, conditions: [structuredClone(current), structuredClone(session.draft)] }
          : structuredClone(session.draft);
      return { ...quest, [session.field]: next };
    }
    if (session.index !== undefined) {
      const items = questConditionItems(quest[session.field]);
      const nextItems = session.draft
        ? items.map((item, index) => index === session.index ? structuredClone(session.draft) : item)
        : items.filter((_, index) => index !== session.index);
      const next = nextItems.length > 1
        ? { op: "and" as const, conditions: nextItems }
        : nextItems[0];
      return { ...quest, [session.field]: next };
    }
    return {
      ...quest,
      [session.field]: structuredClone(session.draft),
    };
  }

  if (session.kind === "objective" && session.index === null) {
    return {
      ...quest,
      objectives: [...quest.objectives, structuredClone(session.draft)],
    };
  }

  if (session.kind === "objective") return {
    ...quest,
    objectives: quest.objectives.map((item, index) =>
      index === session.index ? structuredClone(session.draft) : item,
    ),
  };

  const rewards = quest.rewards ?? [];
  if (session.index === null)
    return { ...quest, rewards: [...rewards, structuredClone(session.draft)] };
  return {
    ...quest,
    rewards: rewards.map((reward, index) =>
      index === session.index ? structuredClone(session.draft) : reward,
    ),
  };
}
