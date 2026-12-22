"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ProjectedFlowQuest, QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import type { QuestFlowSelection } from "@/features/studio-flow/components/flow/quest-flow-save";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import { normalizeQuestDraft, type QuestDraft } from "./quest-editor-model";
import { selectionForSave, type QuestIdentity } from "./quest-studio-model";

export type PendingNavigation = { kind: "new" } | { kind: "select"; id: string };

/** Selects the quest a deep link names, once, while nothing is selected yet. */
function useQuestDeepLink({
  projection,
  idle,
  onTarget,
}: {
  projection: QuestFlowAuthoringProjection | undefined;
  idle: boolean;
  onTarget: (projection: QuestFlowAuthoringProjection, target: ProjectedFlowQuest) => void;
}) {
  const searchParams = useSearchParams();
  const deepLinkRef = useRef<string | null>(null);
  const select = useEffectEvent(onTarget);
  useEffect(() => {
    if (!projection || !idle) return;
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
    select(projection, target);
  }, [idle, projection, searchParams]);
}

/** The quest being edited: its draft, the selection it saves against, and the transitions between quests. */
export function useQuestDraftSession(projection: QuestFlowAuthoringProjection | undefined) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<QuestDraft | null>(null);
  const [newIdentity, setNewIdentity] = useState<QuestIdentity | null>(null);
  const [selectionSnapshot, setSelectionSnapshot] = useState<QuestFlowSelection | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingResources, setPendingResources] = useState<PendingStoryResource[]>([]);
  const dirtyRef = useRef(false);
  const selected = useMemo(
    () => projection?.quests.find((quest) => quest.nodeId === selectedId) ?? null,
    [projection, selectedId],
  );

  const markDirty = (value: boolean) => {
    setDirty(value);
    dirtyRef.current = value;
  };

  // The draft restarts from the stored quest only when the projection, the quest or its body
  // changes, so the effect reads `selected` as an effect event.
  const loadSelected = useEffectEvent(() => {
    if (!selected) return;
    if (dirtyRef.current) return;
    setDraft(normalizeQuestDraft(selected.body));
    if (projection) setSelectionSnapshot(selectionForSave(projection, selected, null));
    setNewIdentity(null);
    markDirty(false);
    setPendingResources([]);
    setReloadRequired(false);
  });
  useEffect(() => {
    loadSelected();
  }, [projection, selected?.nodeId, selected?.body]);

  useQuestDeepLink({
    projection,
    idle: !selectionSnapshot && !draft,
    onTarget: (current, target) => {
      setSelectionSnapshot(selectionForSave(current, target, null));
      setSelectedId(target.nodeId);
    },
  });

  const loadQuest = (source: QuestFlowAuthoringProjection, quest: ProjectedFlowQuest) => {
    setDraft(normalizeQuestDraft(quest.body));
    setSelectionSnapshot(selectionForSave(source, quest, null));
    setSelectedId(quest.nodeId);
    setNewIdentity(null);
    setPendingResources([]);
    markDirty(false);
    setReloadRequired(false);
  };

  return {
    selectedId,
    selected,
    draft,
    newIdentity,
    selectionSnapshot,
    reloadRequired,
    dirty,
    pendingResources,
    change: (next: QuestDraft) => {
      setDraft(next);
      markDirty(true);
    },
    addPendingResources: (pending: PendingStoryResource[]) =>
      setPendingResources((current) => [...current, ...pending]),
    navigate: (navigation: PendingNavigation) => {
      setPendingResources([]);
      setReloadRequired(false);
      markDirty(false);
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
      markDirty(true);
    },
    loadQuest,
    commitSaved: (saved: QuestDraft) => {
      markDirty(false);
      setDraft(saved);
      setPendingResources([]);
    },
    requireReload: (selection: QuestFlowSelection) => {
      if (!selection.quest) setSelectedId(selection.nodeId);
      setReloadRequired(true);
    },
    acceptPersisted: (
      source: QuestFlowAuthoringProjection,
      persisted: ProjectedFlowQuest,
      selection: QuestFlowSelection,
    ) => {
      setSelectedId(persisted.nodeId);
      setSelectionSnapshot(selectionForSave(source, persisted, null));
      setReloadRequired(false);
      if (!selection.quest) setNewIdentity(null);
    },
    clearSelection: () => {
      setSelectedId(null);
      setSelectionSnapshot(null);
      setDraft(null);
      markDirty(false);
      setPendingResources([]);
    },
  };
}

export type QuestDraftSession = ReturnType<typeof useQuestDraftSession>;
