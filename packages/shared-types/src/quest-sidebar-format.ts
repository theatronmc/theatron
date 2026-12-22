import type { StyledTextDecorations } from "./permission-styled-text";
import { compareCodeUnits } from "./code-unit-order";

export interface QuestSidebarTextStyle {
  color: string;
  decorations?: StyledTextDecorations;
}

export interface QuestSidebarFormat {
  title: QuestSidebarTextStyle;
  active: QuestSidebarTextStyle;
  completed: QuestSidebarTextStyle;
  progress: QuestSidebarTextStyle;
  /** Blank scoreboard rows; omitted values preserve the original compact layout. */
  titleGap?: number;
  objectiveGap?: number;
  bossBar?: { mode: "objective" | "quest"; color: "green" | "blue" | "red" | "purple" | "pink" | "white" };
}

export const DEFAULT_QUEST_SIDEBAR_FORMAT: QuestSidebarFormat = {
  title: { color: "#FFAA00", decorations: { bold: true } },
  active: { color: "#FFFFFF" },
  completed: { color: "#AAAAAA" },
  progress: { color: "#FFAA00" },
};

export function isQuestSidebarFormat(value: unknown): value is QuestSidebarFormat {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const format = value as Record<string, unknown>;
  if (
    Object.keys(format).some(
      (key) => !["active", "completed", "progress", "title", "titleGap", "objectiveGap", "bossBar"].includes(key),
    )
  )
    return false;
  if (format.bossBar !== undefined) {
    const bar = format.bossBar as Record<string, unknown>;
    if (
      !bar ||
      typeof bar !== "object" ||
      Array.isArray(bar) ||
      Object.keys(bar).sort(compareCodeUnits).join(",") !== "color,mode" ||
      typeof bar.mode !== "string" ||
      !["objective", "quest"].includes(bar.mode) ||
      typeof bar.color !== "string" ||
      !["green", "blue", "red", "purple", "pink", "white"].includes(bar.color)
    )
      return false;
  }
  for (const key of ["titleGap", "objectiveGap"]) {
    if (
      format[key] !== undefined &&
      (typeof format[key] !== "number" || !Number.isInteger(format[key]) || format[key] < 0 || format[key] > 3)
    )
      return false;
  }
  return ["title", "active", "completed", "progress"].every((key) => {
    const value = format[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const style = value as Record<string, unknown>;
    if (
      Object.keys(style).some((key) => key !== "color" && key !== "decorations") ||
      typeof style.color !== "string" ||
      !/^#[0-9A-Fa-f]{6}$/.test(style.color)
    )
      return false;
    if (style.decorations === undefined) return true;
    return (
      !!style.decorations &&
      typeof style.decorations === "object" &&
      !Array.isArray(style.decorations) &&
      Object.entries(style.decorations).every(
        ([key, enabled]) => ["bold", "italic", "underline", "strikethrough"].includes(key) && enabled === true,
      )
    );
  });
}

/** Native scoreboard layout, including a reserved overflow row when needed. */
export function questSidebarLayout(count: number, format: QuestSidebarFormat) {
  const titleGap = count > 0 ? (format.titleGap ?? 0) : 0;
  const objectiveGap = format.objectiveGap ?? 0;
  const fullRows = titleGap + count + Math.max(0, count - 1) * objectiveGap;
  const visible = fullRows <= 15 ? count : Math.floor((15 - titleGap - 1) / (1 + objectiveGap));
  const hidden = count - visible;
  return {
    titleGap,
    objectiveGap,
    visible,
    hidden,
    rows: titleGap + visible + Math.max(0, visible - 1) * objectiveGap + (hidden ? objectiveGap + 1 : 0),
  };
}
