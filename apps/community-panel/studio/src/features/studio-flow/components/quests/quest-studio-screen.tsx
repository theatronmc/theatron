"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { LayoutGroup, MotionConfig } from "framer-motion";
import { useAuthoringServer, useServerComposition } from "@/features/authoring-kernel/public";
import { useFlowQuestAuthoringProjection } from "@/features/studio-flow/api/get-flow-quest-authoring-projection";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { useServerActionBarPlacement, useServerSave } from "@/components/navigation/server-save-guard";
import { projectGuidedQuestRewardActions } from "@/features/studio-flow/components/flow/quest-reward-actions";
import { QuestEditorPane } from "./quest-editor-pane";
import { QuestInspectorHost } from "./quest-inspector-host";
import { QuestLibrary } from "./quest-library";
import { useQuestDraftSession } from "./use-quest-draft-session";
import { useQuestInspectorSession } from "./use-quest-inspector-session";
import { useQuestNavigationGuard } from "./use-quest-navigation-guard";
import { useQuestPersistence } from "./use-quest-persistence";

export function QuestStudioScreen() {
  const t = useTranslations("QuestStudio");
  const { serverId } = useAuthoringServer();
  const composition = useServerComposition(serverId);
  const projectionQuery = useFlowQuestAuthoringProjection(composition.data?.id, "guided");
  const [search, setSearch] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const projection = projectionQuery.data;
  const loadError = (composition.isError && !composition.data) || (projectionQuery.isError && !projectionQuery.data);
  const session = useQuestDraftSession(projection);
  const { selected, selectedId, draft, newIdentity, reloadRequired, dirty } = session;
  const persistence = useQuestPersistence({
    compositionId: composition.data?.id,
    projection,
    projectionQuery,
    session,
    onDeleted: () => setDeleteOpen(false),
  });
  const inspectors = useQuestInspectorSession(draft);
  const navigation = useQuestNavigationGuard({
    dirty,
    perform: (target) => {
      inspectors.dismiss();
      session.navigate(target);
    },
  });
  const rewardActions = useMemo(
    () => (selected && projection ? projectGuidedQuestRewardActions(projection, selected) : undefined),
    [projection, selected],
  );
  const quests = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (projection?.quests ?? [])
      .filter((quest) => !needle || `${quest.body.title} ${quest.questKey}`.toLowerCase().includes(needle))
      .map((quest) => ({ id: quest.nodeId, label: quest.body.title.trim() || t("newQuest") }));
  }, [projection?.quests, search, t]);
  const resources = useMemo<StoryAuthoringResource[]>(
    () =>
      (projection?.storyResources ?? []).map((resource) => ({
        ...resource,
        kind: resource.kind === "variable" ? "variable" : "external",
      })),
    [projection?.storyResources],
  );
  const allResources = useMemo(
    () => [...resources, ...session.pendingResources],
    [resources, session.pendingResources],
  );
  const resourceLabels = useMemo(
    () => new Map(allResources.map((resource) => [resource.key, resource.label])),
    [allResources],
  );

  useServerActionBarPlacement("inline");
  useServerSave({
    publicationScope: "studio:quests",
    dirty,
    saving: persistence.saving,
    canSave: !reloadRequired,
    onSave: persistence.saveDraft,
    onConflictReload: persistence.reloadSelection,
  });

  const moveObjective = (index: number, offset: number) => {
    if (!draft || index + offset < 0 || index + offset >= draft.objectives.length) return;
    const objectives = [...draft.objectives];
    const removed = objectives.splice(index, 1);
    objectives.splice(index + offset, 0, ...removed);
    session.change({ ...draft, objectives });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <QuestLibrary
        quests={quests}
        search={search}
        selectedId={selectedId}
        isLoading={composition.isLoading || projectionQuery.isLoading}
        loadError={loadError}
        onSearchChange={setSearch}
        onSelect={(id) => navigation.request({ kind: "select", id })}
        onCreate={() => {
          if (!loadError) navigation.request({ kind: "new" });
        }}
      />
      <MotionConfig reducedMotion="user">
        <LayoutGroup id="quest-studio-inspector">
          <div
            data-testid="quest-editor-region"
            className="relative flex min-h-0 min-w-0 w-full flex-1 overflow-hidden md:h-full"
          >
            <QuestEditorPane
              loadError={loadError}
              refreshWarning={(composition.isError || projectionQuery.isError) && !loadError && !reloadRequired}
              draft={draft}
              contentKey={selectedId ?? newIdentity?.nodeId ?? "none"}
              reloadRequired={reloadRequired}
              reloading={projectionQuery.isFetching}
              selected={selected}
              projection={projection}
              serverId={serverId}
              rewardActions={rewardActions}
              resourceLabels={resourceLabels}
              overviewHandlers={{
                onAddCondition: inspectors.addCondition,
                onEditCondition: inspectors.editCondition,
                onAddObjective: inspectors.addObjective,
                onEditObjective: inspectors.editObjective,
                onMoveObjective: moveObjective,
                onAddReward: inspectors.addReward,
                onEditReward: inspectors.editReward,
              }}
              onReload={() => void persistence.reloadSelection()}
              onChange={session.change}
              onDelete={() => setDeleteOpen(true)}
              onCreate={() => navigation.request({ kind: "new" })}
            />
            <QuestInspectorHost
              inspector={inspectors.inspector}
              sessionKey={inspectors.session}
              open={inspectors.open}
              trigger={inspectors.trigger}
              draft={draft}
              resources={allResources}
              compositionId={composition.data?.id}
              serverId={serverId}
              onChange={session.change}
              onAddPendingResources={session.addPendingResources}
              onClose={inspectors.close}
              onExitComplete={inspectors.finishExit}
            />
          </div>
        </LayoutGroup>
      </MotionConfig>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        confirmLabel={t("delete")}
        onConfirm={persistence.deleteQuest}
      />
      <ConfirmDialog
        open={navigation.discardOpen}
        onOpenChange={navigation.setDiscardOpen}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discard")}
        onConfirm={navigation.confirmDiscard}
      />
    </div>
  );
}
