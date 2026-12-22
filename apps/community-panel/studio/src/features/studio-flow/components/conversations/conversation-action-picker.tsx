"use client";

import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  CONVERSATION_ACTION_TYPES,
  NPC_INTERACTION_SPECS,
  type ConversationActionType,
} from "@apeyron-engineering/shared-types";
import { AuthoringPickerDialog, type AuthoringPickerItem } from "@/features/authoring-kernel/public";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { lockedPickerFields, useFlowNodeLock } from "@/features/studio-flow/hooks/use-flow-node-lock";
import { PLAYER_ACTION_ICON, playerActionLabel } from "./conversation-action-catalog";

export type ConversationPickerValue = ConversationActionType | "condition";

export function ConversationActionPicker({
  open,
  onPick,
  onClose,
}: Readonly<{
  open: boolean;
  onPick: (value: ConversationPickerValue) => void;
  onClose: () => void;
}>) {
  const t = useTranslations("ConversationActions");
  const picker = useTranslations("ConversationActionPicker");
  const nodeText = useFlowNodeText();
  const lockOf = useFlowNodeLock();
  const actionItems: Array<AuthoringPickerItem<ConversationPickerValue>> = CONVERSATION_ACTION_TYPES.map(
    (actionType) => {
      const spec = NPC_INTERACTION_SPECS.find((candidate) => candidate.type === actionType);
      return {
        id: actionType,
        label: playerActionLabel(t, actionType),
        hint: nodeText.kindHint(actionType, spec?.hint ?? picker("fallbackHint")),
        group: picker("actions"),
        value: actionType,
        icon: PLAYER_ACTION_ICON[actionType],
      };
    },
  );
  return (
    <AuthoringPickerDialog<ConversationPickerValue>
      open={open}
      title={picker("title")}
      searchPlaceholder={picker("search")}
      emptyLabel={picker("empty")}
      groupOrder={[picker("actions"), picker("conditions")]}
      items={[
        ...actionItems.map((item) => ({ ...item, ...lockedPickerFields(lockOf(item.value)) })),
        {
          id: "condition",
          value: "condition",
          label: t("ifElse"),
          hint: picker("ifElseHint"),
          group: picker("conditions"),
          icon: Sparkles,
        },
      ]}
      onPick={onPick}
      onClose={onClose}
    />
  );
}
