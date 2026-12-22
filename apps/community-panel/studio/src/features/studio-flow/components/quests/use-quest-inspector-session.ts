"use client";

import { useState, type MouseEvent } from "react";
import {
  openConditionSession,
  openObjectiveSession,
  openRewardSession,
  type QuestDraft,
  type QuestInspectorSession,
} from "./quest-editor-model";

export type InspectorTarget = QuestInspectorSession | "new-objective" | "new-reward";

type ButtonClick = MouseEvent<HTMLButtonElement>;

/** The one inspector open beside the editor, and the handlers that open it from the overview. */
export function useQuestInspectorSession(draft: QuestDraft | null) {
  const [session, setSession] = useState(0);
  const [inspector, setInspector] = useState<InspectorTarget | null>(null);
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);

  const show = (target: InspectorTarget, event: ButtonClick) => {
    setTrigger(event.currentTarget);
    setInspector(target);
    setSession((current) => current + 1);
    setOpen(true);
  };

  return {
    session,
    inspector,
    open,
    trigger,
    addCondition: (field: "activation" | "completion", event: ButtonClick) => {
      if (draft) show(openConditionSession(draft, field, { mode: "append" }), event);
    },
    editCondition: (field: "activation" | "completion", index: number, event: ButtonClick) => {
      if (draft) show(openConditionSession(draft, field, { mode: "edit", index }), event);
    },
    addObjective: (event: ButtonClick) => show("new-objective", event),
    editObjective: (index: number, event: ButtonClick) => {
      const objective = draft?.objectives[index];
      if (objective) show(openObjectiveSession(index, objective), event);
    },
    addReward: (event: ButtonClick) => show("new-reward", event),
    editReward: (index: number, event: ButtonClick) => {
      const reward = draft?.rewards?.[index];
      if (reward) show(openRewardSession(index, reward), event);
    },
    close: () => setOpen(false),
    finishExit: () => {
      if (!open) setInspector(null);
    },
    dismiss: () => {
      setOpen(false);
      setInspector(null);
    },
  };
}
