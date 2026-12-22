"use client";

import { useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import * as Dialog from "@radix-ui/react-dialog";
import { Minus, Plus } from "lucide-react";
import {
  DEFAULT_QUEST_SIDEBAR_FORMAT,
  isQuestSidebarFormat,
  questSidebarLayout,
  type QuestSidebarFormat,
  type QuestSidebarTextStyle,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TextDecorationToolbar } from "@/components/ui/text-decoration-toolbar";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";

const FIELDS = ["title", "active", "completed", "progress"] as const;
type StyleKey = (typeof FIELDS)[number];

export function QuestSidebarFormatFields({
  value,
  title,
  onChange,
}: {
  value: unknown;
  title?: string;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}) {
  const t = useTranslations("FlowInspectorSidebar");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<QuestSidebarFormat>();
  const customized = isQuestSidebarFormat(value);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button
          type="button"
          variant="secondary"
          className={customized ? "w-full border border-dotted border-primary" : "w-full"}
          onClick={() => {
            setDraft(customized ? structuredClone(value) : undefined);
          }}
        >
          {customized ? t("editDisplay") : t("customizeDisplay")}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[120] bg-background/60 backdrop-blur-xl" />
        <Dialog.Content
          className="fixed inset-0 z-[121] flex flex-col gap-5 overflow-y-auto p-4 outline-none md:p-6"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header className="glass flex shrink-0 flex-wrap items-center justify-between gap-5 rounded-[28px] px-6 py-5 md:px-8">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">{t("kicker")}</p>
              <Dialog.Title className="mt-1 text-2xl font-semibold tracking-tight">
                {t("customizeDisplay")}
              </Dialog.Title>
              <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {t("description")}
              </Dialog.Description>
            </div>
            <div className="flex gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="ghost">
                  {t("cancel")}
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                onClick={() => {
                  onChange(draft);
                  setOpen(false);
                }}
              >
                {t("apply")}
              </Button>
            </div>
          </header>
          <QuestSidebarEditor title={title ?? t("sampleQuestTitle")} value={draft} onChange={setDraft} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Local editor body; sample objectives never enter authored Quest data. */
export function QuestSidebarEditor({
  title,
  value,
  onChange,
}: {
  title: string;
  value: QuestSidebarFormat | undefined;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}) {
  const t = useTranslations("FlowInspectorSidebar");
  const [selected, setSelected] = useState<StyleKey>("title");
  const count = 3;
  const sampleProgress = 30;
  const barColors = [
    ["green", t("colors.green"), MINECRAFT_COLOR_HEX.green],
    ["blue", t("colors.blue"), MINECRAFT_COLOR_HEX.blue],
    ["red", t("colors.red"), MINECRAFT_COLOR_HEX.red],
    ["purple", t("colors.purple"), MINECRAFT_COLOR_HEX.dark_purple],
    ["pink", t("colors.pink"), MINECRAFT_COLOR_HEX.light_purple],
    ["white", t("colors.white"), MINECRAFT_COLOR_HEX.white],
  ] as const;
  const [tab, setTab] = useState<"text" | "spacing" | "bossbar">("text");
  const format = value ?? DEFAULT_QUEST_SIDEBAR_FORMAT;
  const layout = questSidebarLayout(count, format);
  const label = t(`fields.${selected}`);
  const select = (key: StyleKey, text: string) => (
    <button
      type="button"
      aria-label={t("editField", { field: t(`fields.${key}`) })}
      aria-pressed={selected === key && tab === "text"}
      className="cursor-pointer bg-transparent p-0 font-[inherit] leading-[inherit] [text-shadow:inherit] outline-none hover:bg-foreground/10 focus-visible:bg-primary/20 aria-pressed:bg-foreground/10"
      style={textStyle(format[key])}
      onClick={() => {
        setSelected(key);
        setTab("text");
      }}
    >
      {text}
    </button>
  );
  const gap = (key: "titleGap" | "objectiveGap", caption: string) => (
    <div className="rounded-2xl bg-surface-raised/50 p-5">
      <div>
        <h3 className="text-base font-medium">{key === "titleGap" ? t("belowTitle") : t("betweenObjectives")}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {key === "titleGap" ? t("belowTitleHelp") : t("betweenObjectivesHelp")}
        </p>
      </div>
      <div className="mt-4 flex items-center justify-between rounded-2xl bg-background/40 p-2">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="grid shrink-0 place-items-center p-0"
          aria-label={t("decrease", { caption })}
          disabled={!(format[key] ?? 0)}
          onClick={() => onChange({ ...format, [key]: (format[key] ?? 0) - 1 })}
        >
          <Minus className="size-4" aria-hidden="true" />
        </Button>
        <div className="flex min-w-24 flex-col items-center gap-1 [&_output]:text-3xl [&_output]:font-medium [&_output]:tabular-nums [&_span]:text-[10px] [&_span]:text-muted-foreground">
          <output aria-label={caption}>{format[key] ?? 0}</output>
          <span>{t("emptyLines", { count: format[key] ?? 0 })}</span>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="grid shrink-0 place-items-center p-0"
          aria-label={t("increase", { caption })}
          disabled={(format[key] ?? 0) >= 3}
          onClick={() => onChange({ ...format, [key]: (format[key] ?? 0) + 1 })}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
  return (
    <main className="relative grid min-h-0 flex-1 grid-cols-1 items-start gap-6 pt-16 md:grid-cols-[380px_minmax(0,1fr)] lg:grid-cols-[420px_minmax(0,1fr)]">
      {format.bossBar && (
        <div className="absolute left-1/2 top-2 z-10 w-[364px] max-w-full -translate-x-1/2 text-center">
          <button
            type="button"
            aria-label={t("editBossBarTitle")}
            className="mb-1 font-minecraft text-base leading-[18px] [text-shadow:2px_2px_var(--minecraft-color-black)]"
            style={textStyle(format.active)}
            onClick={() => {
              setSelected("active");
              setTab("text");
            }}
          >
            {t("sampleObjective", { number: "1" })}
          </button>
          <div
            role="progressbar"
            aria-label={t("sampleProgress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={format.bossBar.mode === "quest" ? 43 : sampleProgress}
            className="relative h-2.5 w-full bg-[length:364px_10px] bg-no-repeat [image-rendering:pixelated]"
            style={{ backgroundImage: `url(/minecraft/boss-bar/${format.bossBar.color}_background.png)` }}
          >
            <div
              className="absolute inset-y-0 left-0 bg-[length:364px_10px] bg-no-repeat [image-rendering:pixelated]"
              style={{
                backgroundImage: `url(/minecraft/boss-bar/${format.bossBar.color}_progress.png)`,
                width: `${format.bossBar.mode === "quest" ? (sampleProgress + 100) / 3 : sampleProgress}%`,
              }}
            />
          </div>
        </div>
      )}
      <section
        aria-label={t("sidebarTools")}
        className="glass order-2 w-full rounded-[28px] p-6 md:order-1 md:max-h-[calc(100dvh-210px)] md:overflow-y-auto lg:p-7"
      >
        <div
          className="grid grid-cols-3 gap-1 rounded-full bg-background/40 p-1 [&_button]:rounded-full [&_button]:px-5 [&_button]:py-3 [&_button]:text-sm [&_button]:font-medium [&_button]:text-muted-foreground [&_button]:outline-none [&_button:hover]:text-foreground [&_button:focus-visible]:bg-primary/20 [&_button[aria-pressed=true]]:bg-surface-raised [&_button[aria-pressed=true]]:text-foreground"
          role="group"
          aria-label={t("sidebarCustomization")}
        >
          <button type="button" aria-pressed={tab === "text"} onClick={() => setTab("text")}>
            {t("tabs.text")}
          </button>
          <button type="button" aria-pressed={tab === "spacing"} onClick={() => setTab("spacing")}>
            {t("tabs.spacing")}
          </button>
          <button type="button" aria-pressed={tab === "bossbar"} onClick={() => setTab("bossbar")}>
            {t("tabs.bossBar")}
          </button>
        </div>
        {tab === "text" ? (
          <div className="mt-7">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">{t("youAreEditing")}</p>
            <Select
              value={selected}
              onValueChange={(value) => {
                const field = FIELDS.find((key) => key === value);
                if (field) setSelected(field);
              }}
            >
              <SelectTrigger aria-label={t("elementToCustomize")} className="mt-2 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-[122]">
                {FIELDS.map((key) => (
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
                {[
                  MINECRAFT_COLOR_HEX.white,
                  MINECRAFT_COLOR_HEX.gray,
                  MINECRAFT_COLOR_HEX.gold,
                  MINECRAFT_COLOR_HEX.yellow,
                  MINECRAFT_COLOR_HEX.green,
                  MINECRAFT_COLOR_HEX.aqua,
                  MINECRAFT_COLOR_HEX.light_purple,
                  MINECRAFT_COLOR_HEX.red,
                ].map((color) => (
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
        ) : tab === "spacing" ? (
          <div className="mt-7">
            <h2 className="text-xl font-semibold tracking-tight">{t("spacingTitle")}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t("spacingHelp")}</p>
            <div className="mt-6 space-y-4">
              {gap("titleGap", t("spaceBelowTitle"))}
              {gap("objectiveGap", t("spaceBetweenObjectives"))}
            </div>
          </div>
        ) : (
          <div className="mt-7 space-y-6">
            <div>
              <h2 className="text-xl font-semibold">{t("bossBarTitle")}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{t("bossBarHelp")}</p>
            </div>
            <label className="flex flex-col gap-3 text-sm">
              <span>{t("showProgress")}</span>
              <Select
                value={format.bossBar?.mode ?? "off"}
                onValueChange={(mode) => {
                  if (mode === "off") {
                    const next = { ...format };
                    delete next.bossBar;
                    onChange(next);
                  } else if (mode === "objective" || mode === "quest")
                    onChange({ ...format, bossBar: { mode, color: format.bossBar?.color ?? "green" } });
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
            {format.bossBar && (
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
                        aria-pressed={format.bossBar?.color === color}
                        className="size-7 shrink-0 cursor-pointer rounded-full border-0 outline-none hover:scale-110 focus-visible:scale-125 aria-pressed:scale-125"
                        style={{ background: hex }}
                        onClick={() => onChange({ ...format, bossBar: { ...format.bossBar!, color } })}
                      />
                    ))}
                  </div>
                </fieldset>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {format.bossBar.mode === "quest" ? t("bossBarNoteQuest") : t("bossBarNoteObjective")}
                </p>
              </>
            )}
          </div>
        )}
        <Button type="button" variant="secondary" size="sm" className="mt-6 w-full" onClick={() => onChange(undefined)}>
          {t("restoreDefault")}
        </Button>
      </section>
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
    </main>
  );
}

function textStyle(style: QuestSidebarTextStyle): CSSProperties {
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
