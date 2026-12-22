"use client";

import { useTranslations } from "next-intl";
import type { QuestSidebarFormat } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TextDecorationToolbar } from "@/components/ui/text-decoration-toolbar";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";
import { QUEST_SIDEBAR_FIELDS, type QuestSidebarStyleKey } from "./quest-sidebar-format-model";

const TEXT_COLORS = [
  MINECRAFT_COLOR_HEX.white,
  MINECRAFT_COLOR_HEX.gray,
  MINECRAFT_COLOR_HEX.gold,
  MINECRAFT_COLOR_HEX.yellow,
  MINECRAFT_COLOR_HEX.green,
  MINECRAFT_COLOR_HEX.aqua,
  MINECRAFT_COLOR_HEX.light_purple,
  MINECRAFT_COLOR_HEX.red,
];

export function QuestSidebarTextTab({
  format,
  selected,
  onSelect,
  onChange,
}: Readonly<{
  format: QuestSidebarFormat;
  selected: QuestSidebarStyleKey;
  onSelect: (key: QuestSidebarStyleKey) => void;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  const label = t(`fields.${selected}`);
  return (
    <div className="mt-7">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">{t("youAreEditing")}</p>
      <Select
        value={selected}
        onValueChange={(value) => {
          const field = QUEST_SIDEBAR_FIELDS.find((key) => key === value);
          if (field) onSelect(field);
        }}
      >
        <SelectTrigger aria-label={t("elementToCustomize")} className="mt-2 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="z-[122]">
          {QUEST_SIDEBAR_FIELDS.map((key) => (
            <SelectItem key={key} value={key}>
              {t(`fields.${key}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t("styleApplies")}</p>
      <fieldset className="mt-7 space-y-4">
        <legend className="sr-only">{label}</legend>
        <p className="text-xs font-medium text-foreground">{t("textColor")}</p>
        <div className="flex items-center justify-between gap-2 [&_button]:size-7 [&_button]:shrink-0 [&_button]:cursor-pointer [&_button]:rounded-full [&_button]:border-0 [&_button]:outline-none [&_button:hover]:scale-110 [&_button:focus-visible]:scale-125 [&_button[aria-pressed=true]]:scale-125">
          {TEXT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t("useColor", { color })}
              aria-pressed={format[selected].color === color}
              style={{ background: color }}
              onClick={() => onChange({ ...format, [selected]: { ...format[selected], color } })}
            />
          ))}
        </div>
        <label className="flex items-center gap-3 rounded-2xl bg-background/40 px-4 py-2 text-sm">
          <input
            type="color"
            aria-label={t("colorOf", { label })}
            className="size-8 cursor-pointer border-0 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0"
            value={format[selected].color}
            onChange={(event) =>
              onChange({
                ...format,
                [selected]: { ...format[selected], color: event.currentTarget.value.toUpperCase() },
              })
            }
          />
          <span className="font-mono text-muted-foreground">{format[selected].color}</span>
          <span className="ml-auto text-xs text-muted-foreground">{t("custom")}</span>
        </label>
        <p className="text-xs font-medium text-foreground">{t("formatting")}</p>
        <TextDecorationToolbar
          value={format[selected].decorations}
          onChange={(decorations) =>
            onChange({
              ...format,
              [selected]: { color: format[selected].color, ...(decorations ? { decorations } : {}) },
            })
          }
        />
      </fieldset>
    </div>
  );
}
