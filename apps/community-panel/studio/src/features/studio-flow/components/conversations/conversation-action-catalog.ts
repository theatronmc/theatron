import { FlaskConical, MapPin, PackagePlus, SlidersHorizontal, Sparkles, Star, Volume2 } from "lucide-react";
import type { useTranslations } from "next-intl";
import type { ConversationActionType } from "@apeyron-engineering/shared-types";

export type ConversationActionsT = ReturnType<typeof useTranslations<"ConversationActions">>;

function actionKey(actionType: ConversationActionType): string {
  return actionType.replace("action.", "");
}

export function playerActionLabel(t: ConversationActionsT, actionType: ConversationActionType): string {
  return t(`labels.${actionKey(actionType)}` as "labels.variable-set");
}

export const PLAYER_ACTION_ICON = {
  "action.variable-set": SlidersHorizontal,
  "action.player-give-item": PackagePlus,
  "action.player-give-experience": Star,
  "action.player-teleport": MapPin,
  "action.player-effect": FlaskConical,
  "action.player-sound": Volume2,
  "action.npc-gesture": Sparkles,
} satisfies Record<ConversationActionType, typeof Sparkles>;
