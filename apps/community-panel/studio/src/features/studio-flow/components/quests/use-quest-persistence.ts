"use client";

import type { FlowQuestDraft, QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import { useSaveCompositionUnit } from "@/features/authoring-kernel/public";
import type { useFlowQuestAuthoringProjection } from "@/features/studio-flow/api/get-flow-quest-authoring-projection";
import {
  questFlowDeleteInput,
  questFlowSaveInput,
  useQuestFlowSaveErrorText,
} from "@/features/studio-flow/components/flow/quest-flow-save";
import { pendingStoryResourceInput } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { QuestDraftSession } from "./use-quest-draft-session";
import { draftWithStableIdentities, pendingResourcesForQuestSave, selectionForSave } from "./quest-studio-model";

type ProjectionQuery = ReturnType<typeof useFlowQuestAuthoringProjection>;

type Refetched = { ok: false } | { ok: true; data: QuestFlowAuthoringProjection | undefined };

async function refetchProjection(query: ProjectionQuery): Promise<Refetched> {
  try {
    const refreshed = await query.refetch();
    return refreshed.error ? { ok: false } : { ok: true, data: refreshed.data };
  } catch {
    return { ok: false };
  }
}

/** Save, delete and reload of the selected quest against the composition. */
export function useQuestPersistence({
  compositionId,
  projection,
  projectionQuery,
  session,
  onDeleted,
}: {
  compositionId: string | undefined;
  projection: QuestFlowAuthoringProjection | undefined;
  projectionQuery: ProjectionQuery;
  session: QuestDraftSession;
  onDeleted: () => void;
}) {
  const saveErrorText = useQuestFlowSaveErrorText();
  const save = useSaveCompositionUnit();
  const withSaveErrorText = <T>(build: () => T): T => {
    try {
      return build();
    } catch (error) {
      const text = saveErrorText(error);
      throw text ? new Error(text) : error;
    }
  };

  const reloadSelection = async () => {
    const refreshed = await refetchProjection(projectionQuery);
    if (!refreshed.ok) return;
    const next = session.selectedId
      ? refreshed.data?.quests.find((quest) => quest.nodeId === session.selectedId)
      : undefined;
    if (!next || !refreshed.data) return;
    session.loadQuest(refreshed.data, next);
  };

  const saveDraft = async () => {
    const { draft, selectionSnapshot, newIdentity, pendingResources } = session;
    if (!compositionId || !projection || !draft) return;
    const normalizedDraft = draftWithStableIdentities(draft);
    const selection = selectionSnapshot ?? (newIdentity ? selectionForSave(projection, null, newIdentity) : null);
    if (!selection) return;
    const input = withSaveErrorText(() => questFlowSaveInput(selection, normalizedDraft as FlowQuestDraft));
    input.createComponents.push(
      ...pendingResourcesForQuestSave(input, pendingResources).map(pendingStoryResourceInput),
    );
    await save.mutateAsync({ compositionId, input });
    session.commitSaved(normalizedDraft);
    const refreshed = await refetchProjection(projectionQuery);
    const persisted = refreshed.ok
      ? refreshed.data?.quests.find((quest) => quest.nodeId === selection.nodeId)
      : undefined;
    if (refreshed.ok && refreshed.data && persisted) session.acceptPersisted(refreshed.data, persisted, selection);
    else session.requireReload(selection);
  };

  const deleteQuest = async () => {
    const selection = session.selectionSnapshot;
    if (!compositionId || !projection || !session.selected || !selection) return;
    await save.mutateAsync({
      compositionId,
      input: withSaveErrorText(() => questFlowDeleteInput(selection)),
    });
    onDeleted();
    session.clearSelection();
    // The delete is already committed; a refresh failure must not report it as a write failure.
    await refetchProjection(projectionQuery);
  };

  return { saving: save.isPending, saveDraft, deleteQuest, reloadSelection };
}
