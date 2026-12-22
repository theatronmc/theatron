"use client";

import Link from "@/components/navigation/guarded-link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type MouseEvent } from "react";
import { LayoutGroup, MotionConfig, motion } from "framer-motion";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { BookOpenText, CircleAlert, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import {
  STORY_TEXT_CONTEXT,
  type FlowQuestDraft,
  type ProjectedFlowQuest,
  type QuestFlowAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import {
  useAuthoringServer,
  useSaveCompositionUnit,
  useServerComposition,
  flowBookNodeHref,
} from "@/features/authoring-kernel/public";
import { useFlowQuestAuthoringProjection } from "@/features/studio-flow/api/get-flow-quest-authoring-projection";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import {
  namedResourceIdentity,
  type StoryAuthoringResource,
} from "@/features/studio-flow/components/story/story-authoring-model";
import {
  pendingStoryResourceInput,
  type PendingStoryResource,
} from "@/features/studio-flow/components/story/story-context-resource-creator";
import { useServerActionBarPlacement, useServerSave } from "@/components/navigation/server-save-guard";
import { InlineServerSaveButton } from "@/components/layouts/server-action-bar";
import {
  applyInspectorSession,
  moveReward,
  normalizeQuestCompletionDisplay,
  normalizeQuestDraft,
  openConditionSession,
  openObjectiveSession,
  openRewardSession,
  removeReward,
  type ObjectiveType,
  type QuestDraft,
  type QuestInspectorSession,
} from "./quest-editor-model";
import { QuestConditionInspector } from "./quest-condition-inspector";
import { QuestLibrary } from "./quest-library";
import { QuestObjectiveInspector } from "./quest-objective-inspector";
import { QuestRewardInspector } from "./quest-reward-inspector";
import { QuestOverview } from "./quest-overview";
import { questReadiness } from "./quest-readiness";
import {
  questFlowDeleteInput,
  questFlowSaveInput,
  useQuestFlowSaveErrorText,
  type QuestFlowSelection,
} from "@/features/studio-flow/components/flow/quest-flow-save";
import { projectGuidedQuestRewardActions } from "@/features/studio-flow/components/flow/quest-reward-actions";
import { QuestFlowAdvancedSummary } from "@/features/studio-flow/components/flow/quest-flow-advanced-summary";

export type { ObjectiveType, QuestDraft, QuestObjective, QuestReward } from "./quest-editor-model";

type PendingNavigation = { kind: "new" } | { kind: "select"; id: string };
type InspectorTarget = QuestInspectorSession | "new-objective" | "new-reward";

const OBJECTIVE_LABEL: Record<ObjectiveType, string> = {
  condition: "Condition",
  "kill-entity": "Kill entity",
  "interact-npc": "Interact with NPC",
  "reach-location": "Reach a location",
};

export function QuestStudioScreen() {
  const t = useTranslations("QuestStudio");
  const readinessT = useTranslations("QuestReadiness");
  const saveErrorText = useQuestFlowSaveErrorText();
  const withSaveErrorText = <T,>(build: () => T): T => {
    try {
      return build();
    } catch (error) {
      const text = saveErrorText(error);
      throw text ? new Error(text) : error;
    }
  };
  const { serverId } = useAuthoringServer();
  const searchParams = useSearchParams();
  const composition = useServerComposition(serverId);
  const projectionQuery = useFlowQuestAuthoringProjection(composition.data?.id, "guided");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const save = useSaveCompositionUnit();
  const projection = projectionQuery.data;
  const loadError = (composition.isError && !composition.data) || (projectionQuery.isError && !projectionQuery.data);
  const selected = useMemo(
    () => projection?.quests.find((quest) => quest.nodeId === selectedId) ?? null,
    [projection, selectedId],
  );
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
  const [inspectorSession, setInspectorSession] = useState(0);
  const [draft, setDraft] = useState<QuestDraft | null>(null);
  const [newIdentity, setNewIdentity] = useState<{ pageId: string; nodeId: string; questKey: string } | null>(null);
  const [selectionSnapshot, setSelectionSnapshot] = useState<QuestFlowSelection | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [pendingResources, setPendingResources] = useState<PendingStoryResource[]>([]);
  const [inspector, setInspector] = useState<InspectorTarget | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTrigger, setInspectorTrigger] = useState<HTMLElement | null>(null);
  const dirtyRef = useRef(false);
  const deepLinkRef = useRef<string | null>(null);

  // The draft restarts from the stored quest only when the projection, the quest or its body
  // changes, so the effect reads `selected` as an effect event.
  const loadSelected = useEffectEvent(() => {
    if (!selected) return;
    if (dirtyRef.current) return;
    setDraft(normalizeQuestDraft(selected.body));
    if (projection) setSelectionSnapshot(selectionForSave(projection, selected, null));
    setNewIdentity(null);
    setDirty(false);
    dirtyRef.current = false;
    setPendingResources([]);
    setReloadRequired(false);
  });
  useEffect(() => {
    loadSelected();
  }, [projection, selected?.nodeId, selected?.body]);

  useEffect(() => {
    if (!projection || selectionSnapshot || draft) return;
    const requestedKey = searchParams.get("questKey");
    const requestedNodeId = searchParams.get("nodeId");
    if (!requestedKey && !requestedNodeId) return;
    const request = `${requestedKey ?? ""}:${requestedNodeId ?? ""}`;
    if (deepLinkRef.current === request) return;
    const target = projection.quests.find(
      (quest) =>
        (!requestedKey || quest.questKey === requestedKey) && (!requestedNodeId || quest.nodeId === requestedNodeId),
    );
    if (!target) return;
    deepLinkRef.current = request;
    setSelectionSnapshot(selectionForSave(projection, target, null));
    setSelectedId(target.nodeId);
  }, [draft, projection, searchParams, selectionSnapshot]);

  const performNavigation = (navigation: PendingNavigation) => {
    setPendingResources([]);
    setInspectorOpen(false);
    setInspector(null);
    setReloadRequired(false);
    setDirty(false);
    dirtyRef.current = false;
    if (navigation.kind === "select") {
      const next = projection?.quests.find((quest) => quest.nodeId === navigation.id);
      setSelectionSnapshot(next && projection ? selectionForSave(projection, next, null) : null);
      setSelectedId(navigation.id);
      setDraft(next ? normalizeQuestDraft(next.body) : null);
      setNewIdentity(null);
      return;
    }
    const suffix = crypto.randomUUID();
    const identity = { pageId: crypto.randomUUID(), nodeId: suffix, questKey: `quest:${suffix}` };
    setSelectionSnapshot(projection ? selectionForSave(projection, null, identity) : null);
    setSelectedId(null);
    setNewIdentity(identity);
    setDraft({ title: "", publicAlias: "quest_" + suffix.replace(/-/g, ""), objectives: [], rewards: [] });
    setDirty(true);
    dirtyRef.current = true;
  };
  const requestNavigation = (navigation: PendingNavigation) => {
    if (!dirty) {
      performNavigation(navigation);
      return;
    }
    setPendingNavigation(navigation);
    setDiscardOpen(true);
  };
  const change = (next: QuestDraft) => {
    setDraft(next);
    setDirty(true);
    dirtyRef.current = true;
  };
  const reloadSelection = async () => {
    let refreshed;
    try {
      refreshed = await projectionQuery.refetch();
    } catch {
      return;
    }
    if (refreshed.error) return;
    const next = selectedId ? refreshed.data?.quests.find((quest) => quest.nodeId === selectedId) : undefined;
    if (!next || !refreshed.data) return;
    setDraft(normalizeQuestDraft(next.body));
    setSelectionSnapshot(selectionForSave(refreshed.data, next, null));
    setSelectedId(next.nodeId);
    setNewIdentity(null);
    setPendingResources([]);
    setDirty(false);
    dirtyRef.current = false;
    setReloadRequired(false);
  };
  const saveDraft = async () => {
    if (!composition.data || !projection || !draft) return;
    const normalizedDraft = draftWithStableIdentities(draft);
    const selection = selectionSnapshot ?? (newIdentity ? selectionForSave(projection, null, newIdentity) : null);
    if (!selection) return;
    const input = withSaveErrorText(() => questFlowSaveInput(selection, normalizedDraft as FlowQuestDraft));
    input.createComponents.push(
      ...pendingResourcesForQuestSave(input, pendingResources).map(pendingStoryResourceInput),
    );
    await save.mutateAsync({
      compositionId: composition.data.id,
      input,
    });
    setDirty(false);
    dirtyRef.current = false;
    setDraft(normalizedDraft);
    setPendingResources([]);
    let refreshed;
    try {
      refreshed = await projectionQuery.refetch();
    } catch {
      if (!selection.quest) setSelectedId(selection.nodeId);
      setReloadRequired(true);
      return;
    }
    if (refreshed.error) {
      if (!selection.quest) setSelectedId(selection.nodeId);
      setReloadRequired(true);
      return;
    }
    const persisted = refreshed.data?.quests.find((quest) => quest.nodeId === selection.nodeId);
    if (persisted && refreshed.data) {
      setSelectedId(persisted.nodeId);
      setSelectionSnapshot(selectionForSave(refreshed.data, persisted, null));
      setReloadRequired(false);
    } else {
      if (!selection.quest) setSelectedId(selection.nodeId);
      setReloadRequired(true);
    }
    if (persisted && !selection.quest) setNewIdentity(null);
  };
  const deleteQuest = async () => {
    if (!composition.data || !projection || !selected) return;
    const selection = selectionSnapshot;
    if (!selection) return;
    await save.mutateAsync({
      compositionId: composition.data.id,
      input: withSaveErrorText(() => questFlowDeleteInput(selection)),
    });
    setDeleteOpen(false);
    setSelectedId(null);
    setSelectionSnapshot(null);
    setDraft(null);
    setDirty(false);
    dirtyRef.current = false;
    setPendingResources([]);
    try {
      await projectionQuery.refetch();
    } catch {
      // The delete is already committed; a refresh failure must not report it as a write failure.
    }
  };

  useServerActionBarPlacement("inline");
  useServerSave({
    publicationScope: "studio:quests",
    dirty,
    saving: save.isPending,
    canSave: !reloadRequired,
    onSave: saveDraft,
    onConflictReload: reloadSelection,
  });

  const allResources = useMemo(() => [...resources, ...pendingResources], [resources, pendingResources]);
  const resourceLabels = useMemo(
    () => new Map(allResources.map((resource) => [resource.key, resource.label])),
    [allResources],
  );
  const readiness = draft ? questReadiness(draft, readinessT) : null;
  const addCondition = (field: "activation" | "completion", event: MouseEvent<HTMLButtonElement>) => {
    if (!draft) return;
    setInspectorTrigger(event.currentTarget);
    setInspector(openConditionSession(draft, field, { mode: "append" }));
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const openCondition = (field: "activation" | "completion", index: number, event: MouseEvent<HTMLButtonElement>) => {
    if (!draft) return;
    setInspectorTrigger(event.currentTarget);
    setInspector(openConditionSession(draft, field, { mode: "edit", index }));
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const openNewObjective = (event: MouseEvent<HTMLButtonElement>) => {
    setInspectorTrigger(event.currentTarget);
    setInspector("new-objective");
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const openObjective = (index: number, event: MouseEvent<HTMLButtonElement>) => {
    if (!draft) return;
    setInspectorTrigger(event.currentTarget);
    setInspector(openObjectiveSession(index, draft.objectives[index]));
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const moveObjective = (index: number, offset: number) => {
    if (!draft || index + offset < 0 || index + offset >= draft.objectives.length) return;
    const objectives = [...draft.objectives];
    const [item] = objectives.splice(index, 1);
    objectives.splice(index + offset, 0, item);
    change({ ...draft, objectives });
  };
  const openNewReward = (event: MouseEvent<HTMLButtonElement>) => {
    setInspectorTrigger(event.currentTarget);
    setInspector("new-reward");
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const openReward = (index: number, event: MouseEvent<HTMLButtonElement>) => {
    const reward = draft?.rewards?.[index];
    if (!reward) return;
    setInspectorTrigger(event.currentTarget);
    setInspector(openRewardSession(index, reward));
    setInspectorSession((session) => session + 1);
    setInspectorOpen(true);
  };
  const closeInspector = () => setInspectorOpen(false);
  const finishInspectorExit = () => {
    if (!inspectorOpen) setInspector(null);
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
        onSelect={(id) => requestNavigation({ kind: "select", id })}
        onCreate={() => {
          if (!loadError) requestNavigation({ kind: "new" });
        }}
      />
      <MotionConfig reducedMotion="user">
        <LayoutGroup id="quest-studio-inspector">
          <div
            data-testid="quest-editor-region"
            className="relative flex min-h-0 min-w-0 w-full flex-1 overflow-hidden md:h-full"
          >
            <motion.main
              data-testid="quest-editor-scroll"
              layout="size"
              transition={{ layout: { duration: 0.32, ease: [0.25, 1, 0.5, 1] } }}
              className="glass-strong h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
            >
              <Presence show={(composition.isError || projectionQuery.isError) && !loadError && !reloadRequired}>
                <div
                  role="alert"
                  className="border-status-warning/45 bg-status-warning/10 text-status-warning m-4 rounded-2xl border px-4 py-3 text-sm sm:m-6 lg:m-8"
                >
                  {t("refreshWarning")}
                </div>
              </Presence>
              {loadError ? (
                <div className="grid min-h-full place-items-center p-8 text-center">
                  <p role="alert" className="text-status-danger">
                    {t("loadError")}
                  </p>
                </div>
              ) : draft ? (
                <CrossFade
                  contentKey={selectedId ?? newIdentity?.nodeId ?? "none"}
                  className="flex min-h-full w-full flex-col"
                >
                  <div
                    data-testid="quest-editor-column"
                    className="flex min-h-full w-full flex-1 flex-col gap-5 p-4 sm:p-6 lg:p-8"
                  >
                    <Presence show={reloadRequired}>
                      <div
                        data-testid="quest-reload-required"
                        role="alert"
                        className="border-status-warning/45 bg-status-warning/10 text-status-warning flex items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-sm"
                      >
                        <span>{t("reloadRequired")}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void reloadSelection()}
                          disabled={projectionQuery.isFetching}
                        >
                          {t("reload")}
                        </Button>
                      </div>
                    </Presence>
                    {selected?.mode === "advanced" && projection ? (
                      <>
                        <header className="bg-surface/90 sticky top-0 z-10 flex shrink-0 items-center gap-3 rounded-[28px] p-4 backdrop-blur-xl">
                          <div className="min-w-0 flex-1">
                            <h1 className="text-2xl font-semibold">{draft.title || t("newQuest")}</h1>
                          </div>
                          <Button asChild variant="ghost" size="icon">
                            <Link
                              aria-label={t("openInFlow")}
                              title={t("openInFlow")}
                              href={flowBookNodeHref(
                                `/workspace/servers/${serverId}/studio/flow`,
                                selected.pageId,
                                projection.book?.body.pages.find((entry) => entry.id === selected.pageId)?.chapterId ??
                                  null,
                                selected.nodeId,
                              )}
                            >
                              <Workflow className="size-4" aria-hidden />
                            </Link>
                          </Button>
                        </header>
                        <QuestFlowAdvancedSummary
                          quest={selected}
                          projection={projection}
                          path={`/workspace/servers/${serverId}/studio/flow`}
                        />
                      </>
                    ) : (
                      <>
                        <header className="bg-surface/90 sticky top-0 z-10 flex shrink-0 items-center gap-3 rounded-[28px] p-4 backdrop-blur-xl">
                          <div className="min-w-0 flex-1">
                            <QuestTitleInput value={draft.title} onChange={(title) => change({ ...draft, title })} />
                            {readiness && !readiness.ready ? (
                              <div
                                aria-live="polite"
                                className="text-status-warning mt-2 flex items-start gap-2 text-xs"
                              >
                                <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                                <span>
                                  {readinessT("incomplete", {
                                    summary: readinessSummary(readiness.missing, readinessT),
                                  })}
                                </span>
                              </div>
                            ) : null}
                          </div>
                          {selected ? (
                            <Button asChild variant="ghost" size="icon">
                              <Link
                                aria-label={t("openInFlow")}
                                title={t("openInFlow")}
                                href={flowBookNodeHref(
                                  `/workspace/servers/${serverId}/studio/flow`,
                                  selected.pageId,
                                  projection?.book?.body.pages.find((entry) => entry.id === selected.pageId)
                                    ?.chapterId ?? null,
                                  selected.nodeId,
                                )}
                              >
                                <Workflow className="size-4" aria-hidden />
                              </Link>
                            </Button>
                          ) : null}
                          {selected ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={t("deleteQuest")}
                              onClick={() => setDeleteOpen(true)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          ) : null}
                          <InlineServerSaveButton serverId={serverId} />
                        </header>
                        <QuestOverview
                          objectiveFlowHref={(key) => {
                            if (!selected || !projection) return undefined;
                            for (const page of projection.pages) {
                              const objective = page.body.nodes.find(
                                (node) =>
                                  node.nodeType.startsWith("objective.") &&
                                  node.config.questRef === selected.nodeId &&
                                  node.config.key === key,
                              );
                              if (objective)
                                return flowBookNodeHref(
                                  `/workspace/servers/${serverId}/studio/flow`,
                                  page.body.pageId,
                                  projection.book?.body.pages.find((entry) => entry.id === page.body.pageId)
                                    ?.chapterId ?? null,
                                  objective.id,
                                );
                            }
                            return undefined;
                          }}
                          draft={draft}
                          rewardActions={rewardActions}
                          resourceLabels={resourceLabels}
                          onAddCondition={addCondition}
                          onEditCondition={openCondition}
                          onAddObjective={openNewObjective}
                          onEditObjective={openObjective}
                          onMoveObjective={moveObjective}
                          onObjectiveModeChange={(objectiveMode) => change({ ...draft, objectiveMode })}
                          onAddReward={openNewReward}
                          onEditReward={openReward}
                          onMoveReward={(index, offset) => change(moveReward(draft, index, offset))}
                          onCompletionDisplayChange={(completionDisplay) =>
                            change({ ...draft, completionDisplay: completionDisplay || undefined })
                          }
                        />
                      </>
                    )}
                  </div>
                </CrossFade>
              ) : (
                <EmptyQuestState onCreate={() => requestNavigation({ kind: "new" })} />
              )}
            </motion.main>
            {inspector &&
            inspector !== "new-objective" &&
            inspector !== "new-reward" &&
            inspector.kind === "condition" ? (
              <QuestConditionInspector
                key={inspectorSession}
                open={inspectorOpen}
                field={inspector.field}
                value={inspector.initial}
                resources={allResources}
                returnFocusTo={inspectorTrigger}
                onApply={(condition, pending) => {
                  if (!draft) return;
                  change(applyInspectorSession(draft, { ...inspector, draft: condition }));
                  setPendingResources((current) => [...current, ...pending]);
                  closeInspector();
                }}
                onCancel={closeInspector}
                onExitComplete={finishInspectorExit}
              />
            ) : null}
            {inspector === "new-objective" ? (
              <QuestObjectiveInspector
                key={inspectorSession}
                open={inspectorOpen}
                objective={null}
                flowNative
                resources={allResources}
                compositionId={composition.data?.id}
                serverId={serverId}
                returnFocusTo={inspectorTrigger}
                onApply={(objective, pending) => {
                  if (!draft) return;
                  change(applyInspectorSession(draft, openObjectiveSession(null, objective)));
                  setPendingResources((current) => [...current, ...pending]);
                  closeInspector();
                }}
                onCancel={closeInspector}
                onExitComplete={finishInspectorExit}
              />
            ) : null}
            {inspector &&
            inspector !== "new-objective" &&
            inspector !== "new-reward" &&
            inspector.kind === "objective" ? (
              <QuestObjectiveInspector
                key={inspectorSession}
                open={inspectorOpen}
                objective={inspector.initial}
                flowNative
                resources={allResources}
                compositionId={composition.data?.id}
                serverId={serverId}
                returnFocusTo={inspectorTrigger}
                onApply={(objective, pending) => {
                  if (!draft) return;
                  change(applyInspectorSession(draft, { ...inspector, draft: objective }));
                  setPendingResources((current) => [...current, ...pending]);
                  closeInspector();
                }}
                onCancel={closeInspector}
                onExitComplete={finishInspectorExit}
                onRemove={() => {
                  if (!draft || inspector.index === null) return;
                  change({
                    ...draft,
                    objectives: draft.objectives.filter((_, objectiveIndex) => objectiveIndex !== inspector.index),
                  });
                  closeInspector();
                }}
              />
            ) : null}
            {inspector === "new-reward" ? (
              <QuestRewardInspector
                key={inspectorSession}
                open={inspectorOpen}
                reward={null}
                serverId={serverId}
                hasExperienceReward={!!draft?.rewards?.some((reward) => reward.type === "experience")}
                returnFocusTo={inspectorTrigger}
                onApply={(reward) => {
                  if (!draft) return;
                  change(applyInspectorSession(draft, openRewardSession(null, reward)));
                  closeInspector();
                }}
                onCancel={closeInspector}
                onExitComplete={finishInspectorExit}
              />
            ) : null}
            {inspector && inspector !== "new-objective" && inspector !== "new-reward" && inspector.kind === "reward" ? (
              <QuestRewardInspector
                key={inspectorSession}
                open={inspectorOpen}
                reward={inspector.initial}
                serverId={serverId}
                hasExperienceReward={
                  !!draft?.rewards?.some((reward, index) => reward.type === "experience" && index !== inspector.index)
                }
                returnFocusTo={inspectorTrigger}
                onApply={(reward) => {
                  if (!draft) return;
                  change(applyInspectorSession(draft, { ...inspector, draft: reward }));
                  closeInspector();
                }}
                onCancel={closeInspector}
                onExitComplete={finishInspectorExit}
                onRemove={() => {
                  if (inspector.index === null || !draft) return;
                  change(removeReward(draft, inspector.index));
                  closeInspector();
                }}
              />
            ) : null}
          </div>
        </LayoutGroup>
      </MotionConfig>
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        confirmLabel={t("delete")}
        onConfirm={deleteQuest}
      />
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discard")}
        onConfirm={() => {
          if (pendingNavigation) performNavigation(pendingNavigation);
          setPendingNavigation(null);
        }}
      />
    </div>
  );
}

export function QuestTitleInput({ value, onChange }: { value: string; onChange: (title: string) => void }) {
  const t = useTranslations("QuestStudio");
  return (
    <label className="border-border-strong group mt-1 flex min-w-0 max-w-2xl items-center gap-2 border-b transition-colors focus-within:border-primary">
      <StoryTextField
        context={STORY_TEXT_CONTEXT["quest-title"]}
        wrapperClassName="flex-1"
        value={value}
        maxLength={128}
        placeholder={t("titlePlaceholder")}
        aria-label={t("titleAria")}
        className="h-9 min-w-0 rounded-none bg-transparent px-0 text-2xl font-semibold tracking-tight shadow-none ring-0 focus-visible:ring-0 md:text-2xl"
        onChange={(event) => onChange(event.target.value)}
      />
      <Pencil
        aria-hidden
        className="text-muted-foreground group-focus-within:text-primary size-4 shrink-0 transition-colors"
      />
    </label>
  );
}

function EmptyQuestState({ onCreate }: { onCreate: () => void }) {
  const t = useTranslations("QuestStudio");
  return (
    <div className="grid h-full min-h-[420px] place-items-center p-8 text-center">
      <div className="max-w-md">
        <span className="bg-primary/10 text-primary mx-auto grid size-14 place-items-center rounded-md">
          <BookOpenText className="size-6" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold">{t("emptyTitle")}</h1>
        <p className="text-muted-foreground mt-2 leading-6">{t("emptyDescription")}</p>
        <Button className="mt-6" onClick={onCreate}>
          <Plus className="size-4" /> {t("create")}
        </Button>
      </div>
    </div>
  );
}

function readinessSummary(missing: string[], t: ReturnType<typeof useTranslations<"QuestReadiness">>): string {
  const visible = missing.slice(0, 3).join(", ");
  const remaining = missing.length - 3;
  return remaining > 0 ? t("more", { list: visible, count: remaining }) : visible;
}

function selectionForSave(
  projection: QuestFlowAuthoringProjection,
  quest: ProjectedFlowQuest | null,
  identity: { pageId: string; nodeId: string; questKey: string } | null,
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
