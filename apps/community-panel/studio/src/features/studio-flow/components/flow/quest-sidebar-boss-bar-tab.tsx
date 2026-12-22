"use client";

import { useTranslations } from "next-intl";
import type { QuestSidebarFormat } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";

export function QuestSidebarBossBarTab({
  format,
  onChange,
}: Readonly<{
  format: QuestSidebarFormat;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  const bossBar = format.bossBar;
  const barColors = [
    ["green", t("colors.green"), MINECRAFT_COLOR_HEX.green],
    ["blue", t("colors.blue"), MINECRAFT_COLOR_HEX.blue],
    ["red", t("colors.red"), MINECRAFT_COLOR_HEX.red],
    ["purple", t("colors.purple"), MINECRAFT_COLOR_HEX.dark_purple],
    ["pink", t("colors.pink"), MINECRAFT_COLOR_HEX.light_purple],
    ["white", t("colors.white"), MINECRAFT_COLOR_HEX.white],
  ] as const;
  return (
    <div className="mt-7 space-y-6">
      <div>
        <h2 className="text-xl font-semibold">{t("bossBarTitle")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("bossBarHelp")}</p>
      </div>
      <label className="flex flex-col gap-3 text-sm">
        <span>{t("showProgress")}</span>
        <Select
          value={bossBar?.mode ?? "off"}
          onValueChange={(mode) => {
            if (mode === "off") {
              const next = { ...format };
              delete next.bossBar;
              onChange(next);
            } else if (mode === "objective" || mode === "quest")
              onChange({ ...format, bossBar: { mode, color: bossBar?.color ?? "green" } });
          }}
        >
          <SelectTrigger aria-label={t("bossBarProgress")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[122]">
            <SelectItem value="off">{t("modes.off")}</SelectItem>
            <SelectItem value="objective">{t("modes.objective")}</SelectItem>
            <SelectItem value="quest">{t("modes.quest")}</SelectItem>
          </SelectContent>
        </Select>
      </label>
      {bossBar && (
        <>
          <fieldset className="space-y-4">
            <legend className="mb-4 text-sm">{t("barColor")}</legend>
            <div role="group" aria-label={t("bossBarColor")} className="flex items-center gap-5 py-1">
              {barColors.map(([color, name, hex]) => (
                <button
                  key={color}
                  type="button"
                  aria-label={t("bossBarColorName", { name })}
                  title={name}
                  aria-pressed={bossBar.color === color}
                  className="size-7 shrink-0 cursor-pointer rounded-full border-0 outline-none hover:scale-110 focus-visible:scale-125 aria-pressed:scale-125"
                  style={{ background: hex }}
                  onClick={() => onChange({ ...format, bossBar: { ...bossBar, color } })}
                />
              ))}
            </div>
          </fieldset>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {bossBar.mode === "quest" ? t("bossBarNoteQuest") : t("bossBarNoteObjective")}
          </p>
        </>
      )}
    </div>
  );
}
