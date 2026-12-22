"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import * as Dialog from "@radix-ui/react-dialog";
import {
  DEFAULT_QUEST_SIDEBAR_FORMAT,
  isQuestSidebarFormat,
  type QuestSidebarFormat,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import type { QuestSidebarStyleKey } from "./quest-sidebar-format-model";
import { QuestSidebarBossBarTab } from "./quest-sidebar-boss-bar-tab";
import { QuestSidebarBossBarPreview, QuestSidebarPreview } from "./quest-sidebar-preview";
import { QuestSidebarSpacingTab } from "./quest-sidebar-spacing-tab";
import { QuestSidebarTextTab } from "./quest-sidebar-text-tab";

export function QuestSidebarFormatFields({
  value,
  title,
  onChange,
}: Readonly<{
  value: unknown;
  title?: string;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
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
}: Readonly<{
  title: string;
  value: QuestSidebarFormat | undefined;
  onChange: (value: QuestSidebarFormat | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorSidebar");
  const [selected, setSelected] = useState<QuestSidebarStyleKey>("title");
  const [tab, setTab] = useState<"text" | "spacing" | "bossbar">("text");
  const format = value ?? DEFAULT_QUEST_SIDEBAR_FORMAT;
  const selectTextField = (key: QuestSidebarStyleKey) => {
    setSelected(key);
    setTab("text");
  };
  let tabContent: ReactNode;
  if (tab === "text")
    tabContent = <QuestSidebarTextTab format={format} selected={selected} onSelect={setSelected} onChange={onChange} />;
  else if (tab === "spacing") tabContent = <QuestSidebarSpacingTab format={format} onChange={onChange} />;
  else tabContent = <QuestSidebarBossBarTab format={format} onChange={onChange} />;
  return (
    <main className="relative grid min-h-0 flex-1 grid-cols-1 items-start gap-6 pt-16 md:grid-cols-[380px_minmax(0,1fr)] lg:grid-cols-[420px_minmax(0,1fr)]">
      {format.bossBar && (
        <QuestSidebarBossBarPreview
          bossBar={format.bossBar}
          activeStyle={format.active}
          onEditTitle={() => selectTextField("active")}
        />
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
        {tabContent}
        <Button type="button" variant="secondary" size="sm" className="mt-6 w-full" onClick={() => onChange(undefined)}>
          {t("restoreDefault")}
        </Button>
      </section>
      <QuestSidebarPreview
        title={title}
        format={format}
        pressedKey={tab === "text" ? selected : null}
        onSelect={selectTextField}
      />
    </main>
  );
}
