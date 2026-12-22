"use client";

import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import {
  applyInspectorSession,
  openObjectiveSession,
  openRewardSession,
  removeReward,
  type QuestDraft,
} from "./quest-editor-model";
import { QuestConditionInspector } from "./quest-condition-inspector";
import { QuestObjectiveInspector } from "./quest-objective-inspector";
import { QuestRewardInspector } from "./quest-reward-inspector";
import type { InspectorTarget } from "./use-quest-inspector-session";

/** Renders the inspector the overview opened, applying its result to the draft. */
export function QuestInspectorHost({
  inspector,
  sessionKey,
  open,
  trigger,
  draft,
  resources,
  compositionId,
  serverId,
  onChange,
  onAddPendingResources,
  onClose,
  onExitComplete,
}: Readonly<{
  inspector: InspectorTarget | null;
  sessionKey: number;
  open: boolean;
  trigger: HTMLElement | null;
  draft: QuestDraft | null;
  resources: StoryAuthoringResource[];
  compositionId: string | undefined;
  serverId: string;
  onChange: (draft: QuestDraft) => void;
  onAddPendingResources: (pending: PendingStoryResource[]) => void;
  onClose: () => void;
  onExitComplete: () => void;
}>) {
  if (!inspector) return null;
  const shared = { open, returnFocusTo: trigger, onCancel: onClose, onExitComplete };

  if (inspector === "new-objective") {
    return (
      <QuestObjectiveInspector
        key={sessionKey}
        {...shared}
        objective={null}
        flowNative
        resources={resources}
        compositionId={compositionId}
        serverId={serverId}
        onApply={(objective, pending) => {
          if (!draft) return;
          onChange(applyInspectorSession(draft, openObjectiveSession(null, objective)));
          onAddPendingResources(pending);
          onClose();
        }}
      />
    );
  }
  if (inspector === "new-reward") {
    return (
      <QuestRewardInspector
        key={sessionKey}
        {...shared}
        reward={null}
        serverId={serverId}
        hasExperienceReward={!!draft?.rewards?.some((reward) => reward.type === "experience")}
        onApply={(reward) => {
          if (!draft) return;
          onChange(applyInspectorSession(draft, openRewardSession(null, reward)));
          onClose();
        }}
      />
    );
  }
  switch (inspector.kind) {
    case "condition":
      return (
        <QuestConditionInspector
          key={sessionKey}
          {...shared}
          field={inspector.field}
          value={inspector.initial}
          resources={resources}
          onApply={(condition, pending) => {
            if (!draft) return;
            onChange(applyInspectorSession(draft, { ...inspector, draft: condition }));
            onAddPendingResources(pending);
            onClose();
          }}
        />
      );
    case "objective":
      return (
        <QuestObjectiveInspector
          key={sessionKey}
          {...shared}
          objective={inspector.initial}
          flowNative
          resources={resources}
          compositionId={compositionId}
          serverId={serverId}
          onApply={(objective, pending) => {
            if (!draft) return;
            onChange(applyInspectorSession(draft, { ...inspector, draft: objective }));
            onAddPendingResources(pending);
            onClose();
          }}
          onRemove={() => {
            if (!draft || inspector.index === null) return;
            onChange({
              ...draft,
              objectives: draft.objectives.filter((_, objectiveIndex) => objectiveIndex !== inspector.index),
            });
            onClose();
          }}
        />
      );
    case "reward":
      return (
        <QuestRewardInspector
          key={sessionKey}
          {...shared}
          reward={inspector.initial}
          serverId={serverId}
          hasExperienceReward={
            !!draft?.rewards?.some((reward, index) => reward.type === "experience" && index !== inspector.index)
          }
          onApply={(reward) => {
            if (!draft) return;
            onChange(applyInspectorSession(draft, { ...inspector, draft: reward }));
            onClose();
          }}
          onRemove={() => {
            if (inspector.index === null || !draft) return;
            onChange(removeReward(draft, inspector.index));
            onClose();
          }}
        />
      );
  }
}
