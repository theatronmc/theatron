import type { CSSProperties } from "react";
import type { QuestSidebarTextStyle } from "@apeyron-engineering/shared-types";

export const QUEST_SIDEBAR_FIELDS = ["title", "active", "completed", "progress"] as const;
export type QuestSidebarStyleKey = (typeof QUEST_SIDEBAR_FIELDS)[number];

export function questSidebarTextStyle(style: QuestSidebarTextStyle): CSSProperties {
  return {
    color: style.color,
    fontWeight: style.decorations?.bold ? "bold" : "normal",
    fontStyle: style.decorations?.italic ? "italic" : "normal",
    textDecorationLine:
      [style.decorations?.underline && "underline", style.decorations?.strikethrough && "line-through"]
        .filter(Boolean)
        .join(" ") || "none",
  };
}
