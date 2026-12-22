import { questAdvancedTransitions, type FlowPageBody } from "@apeyron-engineering/shared-types";
import type { QuestTransitionConfirmation } from "@/features/authoring-kernel/save-units/contract";
import { gameplayPageDetail, type FlowBookAuthoringSnapshot } from "./flow-book-projection";

export interface FlowQuestImpact {
  confirmations: QuestTransitionConfirmation[];
  affected: Array<{ questKey: string; title: string; reasons: string[] }>;
}

/** Uses the saved Book, replacing only the Pages included in this save unit. */
export function flowQuestImpact(
  snapshot: FlowBookAuthoringSnapshot,
  replacements: FlowPageBody[],
  deletedPageIds: string[] = [],
): FlowQuestImpact {
  const rows = [...(snapshot.questProjection?.pages ?? [])];
  const open = gameplayPageDetail(snapshot.page);
  if (open) {
    const index = rows.findIndex((entry) => entry.body.pageId === open.body.pageId);
    if (index < 0) rows.push(open);
    else rows[index] = open;
  }
  const before = rows.map((entry) => entry.body);
  const after = before
    .filter((page) => !deletedPageIds.includes(page.pageId))
    .map((page) => replacements.find((entry) => entry.pageId === page.pageId) ?? page);
  for (const page of replacements) if (!after.some((entry) => entry.pageId === page.pageId)) after.push(page);
  const metadata = snapshot.book?.authoringMetadata;
  const latched = Array.isArray(metadata?.advancedQuestKeys)
    ? metadata.advancedQuestKeys.filter((key): key is string => typeof key === "string")
    : [];
  const transitions = questAdvancedTransitions(before, after, latched);
  const confirmations = transitions.map((transition) => {
    const root = rows.find((entry) => entry.body.pageId === transition.pageId);
    return {
      questKey: transition.questKey,
      proposalHash: transition.proposalHash,
      rootPageId: transition.pageId,
      expectedRootLockVersion: root?.lockVersion ?? 0,
      expectedBookLockVersion: snapshot.book?.lockVersion ?? 0,
    };
  });
  return {
    confirmations,
    affected: transitions.map((transition) => ({
      questKey: transition.questKey,
      title:
        snapshot.questProjection?.quests.find((quest) => quest.questKey === transition.questKey)?.body.title ||
        String(
          after.flatMap((page) => page.nodes).find((node) => node.id === transition.nodeId)?.config.title ||
            "New quest",
        ),
      reasons: transition.reasons.map((reason) => reason.message),
    })),
  };
}
