"use client";

import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { questSidebarLayout, type QuestSidebarFormat } from "@apeyron-engineering/shared-types";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";
import { questSidebarTextStyle, type QuestSidebarStyleKey } from "./quest-sidebar-format-model";

const SAMPLE_OBJECTIVE_COUNT = 3;
const SAMPLE_PROGRESS = 30;

export function QuestSidebarBossBarPreview({
  bossBar,
  activeStyle,
  onEditTitle,
}: Readonly<{
  bossBar: NonNullable<QuestSidebarFormat["bossBar"]>;
  activeStyle: QuestSidebarFormat["active"];
  onEditTitle: () => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  return (
    <div className="absolute left-1/2 top-2 z-10 w-[364px] max-w-full -translate-x-1/2 text-center">
      <button
        type="button"
        aria-label={t("editBossBarTitle")}
        className="mb-1 font-minecraft text-base leading-[18px] [text-shadow:2px_2px_var(--minecraft-color-black)]"
        style={questSidebarTextStyle(activeStyle)}
        onClick={onEditTitle}
      >
        {t("sampleObjective", { number: "1" })}
      </button>
      <div
        role="progressbar"
        aria-label={t("sampleProgress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={bossBar.mode === "quest" ? 43 : SAMPLE_PROGRESS}
        className="relative h-2.5 w-full bg-[length:364px_10px] bg-no-repeat [image-rendering:pixelated]"
        style={{ backgroundImage: `url(/minecraft/boss-bar/${bossBar.color}_background.png)` }}
      >
        <div
          className="absolute inset-y-0 left-0 bg-[length:364px_10px] bg-no-repeat [image-rendering:pixelated]"
          style={{
            backgroundImage: `url(/minecraft/boss-bar/${bossBar.color}_progress.png)`,
            width: `${bossBar.mode === "quest" ? (SAMPLE_PROGRESS + 100) / 3 : SAMPLE_PROGRESS}%`,
          }}
        />
      </div>
    </div>
  );
}

export function QuestSidebarPreview({
  title,
  format,
  pressedKey,
  onSelect,
}: Readonly<{
  title: string;
  format: QuestSidebarFormat;
  pressedKey: QuestSidebarStyleKey | null;
  onSelect: (key: QuestSidebarStyleKey) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  const layout = questSidebarLayout(SAMPLE_OBJECTIVE_COUNT, format);
  const select = (key: QuestSidebarStyleKey, text: string) => (
    <button
      type="button"
      aria-label={t("editField", { field: t(`fields.${key}`) })}
      aria-pressed={pressedKey === key}
      className="cursor-pointer bg-transparent p-0 font-[inherit] leading-[inherit] [text-shadow:inherit] outline-none hover:bg-foreground/10 focus-visible:bg-primary/20 aria-pressed:bg-foreground/10"
      style={questSidebarTextStyle(format[key])}
      onClick={() => onSelect(key)}
    >
      {text}
    </button>
  );
  return (
    <section
      aria-label={t("sidebarPreview")}
      className="relative order-1 min-h-[380px] min-w-0 self-stretch md:order-2"
    >
      <div
        className="absolute -right-4 top-1/2 mt-[calc(var(--sidebar-rows)*-12px-18px)] w-max font-minecraft text-base leading-[18px] [text-shadow:2px_2px_var(--minecraft-color-black)] md:-right-[18px]"
        style={{ "--sidebar-rows": layout.rows } as CSSProperties}
      >
        <div className="h-[18px] bg-black/40 px-1 text-center">
          {select("title", title.trim() || t("sampleQuestTitle"))}
        </div>
        <div className="bg-black/30 px-1">
          {Array.from({ length: layout.titleGap }, (_, index) => (
            <div
              key={`title-gap-${index}`}
              className="h-[18px] whitespace-pre"
              aria-hidden="true"
              data-sidebar-gap="title"
            />
          ))}
          {Array.from({ length: layout.visible }, (_, index) => (
            <div key={index}>
              {index > 0 &&
                Array.from({ length: layout.objectiveGap }, (_, gapIndex) => (
                  <div
                    key={gapIndex}
                    className="h-[18px] whitespace-pre"
                    aria-hidden="true"
                    data-sidebar-gap="objective"
                  />
                ))}
              <div className="h-[18px] whitespace-pre">
                <span style={{ color: index === 2 ? MINECRAFT_COLOR_HEX.green : MINECRAFT_COLOR_HEX.gray }}>
                  {index === 2 ? "✓ " : "• "}
                </span>
                {select(index === 2 ? "completed" : "active", t("sampleObjective", { number: String(index + 1) }))}
                {index === 0 && (
                  <>
                    <span style={{ color: MINECRAFT_COLOR_HEX.gray }}> · </span>
                    {select("progress", "3/10")}
                  </>
                )}
              </div>
            </div>
          ))}
          {layout.hidden > 0 && (
            <>
              {Array.from({ length: layout.objectiveGap }, (_, index) => (
                <div key={index} className="h-[18px] whitespace-pre" aria-hidden="true" />
              ))}
              <div className="h-[18px] whitespace-pre" style={{ color: MINECRAFT_COLOR_HEX.gray }}>
                {t("moreObjectives", { count: layout.hidden })}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
