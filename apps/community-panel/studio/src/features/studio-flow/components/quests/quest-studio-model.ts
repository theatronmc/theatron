import type { useTranslations } from "next-intl";
import type { ProjectedFlowQuest, QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import { flowBookNodeHref } from "@/features/authoring-kernel/public";
import { namedResourceIdentity } from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { QuestFlowSelection, questFlowSaveInput } from "@/features/studio-flow/components/flow/quest-flow-save";
import { normalizeQuestCompletionDisplay, type ObjectiveType, type QuestDraft } from "./quest-editor-model";

export type QuestIdentity = { pageId: string; nodeId: string; questKey: string };

const OBJECTIVE_LABEL: Record<ObjectiveType, string> = {
  condition: "Condition",
  "kill-entity": "Kill entity",
  "interact-npc": "Interact with NPC",
  "reach-location": "Reach a location",
};

export function readinessSummary(missing: string[], t: ReturnType<typeof useTranslations<"QuestReadiness">>): string {
  const visible = missing.slice(0, 3).join(", ");
  const remaining = missing.length - 3;
  return remaining > 0 ? t("more", { list: visible, count: remaining }) : visible;
}

export function selectionForSave(
  projection: QuestFlowAuthoringProjection,
  quest: ProjectedFlowQuest | null,
  identity: QuestIdentity | null,
): QuestFlowSelection | null {
  if (quest)
    return {
      projection: structuredClone(projection),
      quest: structuredClone(quest),
      pageId: quest.pageId,
      nodeId: quest.nodeId,
      questKey: quest.questKey,
    };
  if (!identity) return null;
  return { projection: structuredClone(projection), quest: null, ...identity };
}

export function draftWithStableIdentities(draft: QuestDraft): QuestDraft {
  const stable = draft.objectives.filter((objective) => !objective.key.startsWith("draft:") && objective.publicAlias);
  const aliases = new Set(stable.map((objective) => objective.publicAlias));
  const keys = new Set(stable.map((objective) => objective.key));
  const objectives = draft.objectives.map((objective) => {
    if (!objective.key.startsWith("draft:") && objective.publicAlias) return objective;
    const identity = namedResourceIdentity(
      objective.name.trim() || String(objective.display ?? "").trim() || OBJECTIVE_LABEL[objective.type],
      "objective",
      aliases,
    );
    let key = identity.key;
    let suffix = 2;
    while (keys.has(key)) key = identity.key + "-" + suffix++;
    aliases.add(identity.publicAlias);
    keys.add(key);
    return { ...objective, key, publicAlias: identity.publicAlias };
  });
  return {
    ...draft,
    completionDisplay: normalizeQuestCompletionDisplay(draft.completionDisplay),
    objectives,
    rewards: draft.rewards ?? [],
  };
}

/** Only persist context resources still referenced by the canonical Flow payload. */
export function pendingResourcesForQuestSave(
  input: ReturnType<typeof questFlowSaveInput>,
  pending: readonly PendingStoryResource[],
): PendingStoryResource[] {
  const bodies = [
    ...input.createComponents.map((component) => component.body),
    ...input.updateComponents.map((component) => component.input.body),
  ];
  return pending.filter((resource) => bodies.some((body) => containsExactString(body, resource.key)));
}

function containsExactString(value: unknown, needle: string): boolean {
  if (value === needle) return true;
  if (Array.isArray(value)) return value.some((entry) => containsExactString(entry, needle));
  if (value && typeof value === "object")
    return Object.values(value).some((entry) => containsExactString(entry, needle));
  return false;
}

export function questFlowPath(serverId: string): string {
  return `/workspace/servers/${serverId}/studio/flow`;
}

function chapterIdOfPage(projection: QuestFlowAuthoringProjection | undefined, pageId: string): string | null {
  return projection?.book?.body.pages.find((entry) => entry.id === pageId)?.chapterId ?? null;
}

export function questFlowHref(
  serverId: string,
  projection: QuestFlowAuthoringProjection | undefined,
  pageId: string,
  nodeId: string,
): string {
  return flowBookNodeHref(questFlowPath(serverId), pageId, chapterIdOfPage(projection, pageId), nodeId);
}

/** Link to the Flow node of one objective of the selected quest, when its page holds it. */
export function questObjectiveFlowHref(
  serverId: string,
  projection: QuestFlowAuthoringProjection | undefined,
  selected: ProjectedFlowQuest | null,
  key: string,
): string | undefined {
  if (!selected || !projection) return undefined;
  for (const page of projection.pages) {
    const objective = page.body.nodes.find(
      (node) =>
        node.nodeType.startsWith("objective.") && node.config.questRef === selected.nodeId && node.config.key === key,
    );
    if (objective) return questFlowHref(serverId, projection, page.body.pageId, objective.id);
  }
  return undefined;
}
