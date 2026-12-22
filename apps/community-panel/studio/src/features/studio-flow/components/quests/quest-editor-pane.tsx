"use client";

import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { motion } from "framer-motion";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { CrossFade } from "@/components/motion/cross-fade";
import { BookOpenText, Plus } from "lucide-react";
import type { ProjectedFlowQuest, QuestFlowAuthoringProjection } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import type { QuestDraft } from "./quest-editor-model";
import { QuestAdvancedEditor, QuestGuidedEditor, type QuestOverviewHandlers } from "./quest-editor-content";
import type { QuestOverview } from "./quest-overview";

function EmptyQuestState({ onCreate }: Readonly<{ onCreate: () => void }>) {
  const t = useTranslations("QuestStudio");
  return (
    <div className="grid h-full min-h-[420px] place-items-center p-8 text-center">
      <div className="max-w-md">
        <span className="bg-primary/10 text-primary mx-auto grid size-14 place-items-center rounded-md">
          <BookOpenText className="size-6" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold">{t("emptyTitle")}</h1>
        <p className="text-muted-foreground mt-2 leading-6">{t("emptyDescription")}</p>
        <Button className="mt-6" onClick={onCreate}>
          <Plus className="size-4" /> {t("create")}
        </Button>
      </div>
    </div>
  );
}

function ReloadRequiredBanner({ reloading, onReload }: Readonly<{ reloading: boolean; onReload: () => void }>) {
  const t = useTranslations("QuestStudio");
  return (
    <div
      data-testid="quest-reload-required"
      role="alert"
      className="border-status-warning/45 bg-status-warning/10 text-status-warning flex items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-sm"
    >
      <span>{t("reloadRequired")}</span>
      <Button type="button" variant="outline" size="sm" onClick={onReload} disabled={reloading}>
        {t("reload")}
      </Button>
    </div>
  );
}

export function QuestEditorPane({
  loadError,
  refreshWarning,
  draft,
  contentKey,
  reloadRequired,
  reloading,
  selected,
  projection,
  serverId,
  rewardActions,
  resourceLabels,
  overviewHandlers,
  onReload,
  onChange,
  onDelete,
  onCreate,
}: Readonly<{
  loadError: boolean;
  refreshWarning: boolean;
  draft: QuestDraft | null;
  contentKey: string;
  reloadRequired: boolean;
  reloading: boolean;
  selected: ProjectedFlowQuest | null;
  projection: QuestFlowAuthoringProjection | undefined;
  serverId: string;
  rewardActions: ComponentProps<typeof QuestOverview>["rewardActions"];
  resourceLabels: Map<string, string>;
  overviewHandlers: QuestOverviewHandlers;
  onReload: () => void;
  onChange: (draft: QuestDraft) => void;
  onDelete: () => void;
  onCreate: () => void;
}>) {
  const t = useTranslations("QuestStudio");
  let content: ReactNode;
  if (loadError) {
    content = (
      <div className="grid min-h-full place-items-center p-8 text-center">
        <p role="alert" className="text-status-danger">
          {t("loadError")}
        </p>
      </div>
    );
  } else if (draft) {
    content = (
      <CrossFade contentKey={contentKey} className="flex min-h-full w-full flex-col">
        <div
          data-testid="quest-editor-column"
          className="flex min-h-full w-full flex-1 flex-col gap-5 p-4 sm:p-6 lg:p-8"
        >
          <Presence show={reloadRequired}>
            <ReloadRequiredBanner reloading={reloading} onReload={onReload} />
          </Presence>
          {selected?.mode === "advanced" && projection ? (
            <QuestAdvancedEditor draft={draft} selected={selected} projection={projection} serverId={serverId} />
          ) : (
            <QuestGuidedEditor
              draft={draft}
              selected={selected}
              projection={projection}
              serverId={serverId}
              rewardActions={rewardActions}
              resourceLabels={resourceLabels}
              overviewHandlers={overviewHandlers}
              onChange={onChange}
              onDelete={onDelete}
            />
          )}
        </div>
      </CrossFade>
    );
  } else {
    content = <EmptyQuestState onCreate={onCreate} />;
  }
  return (
    <motion.main
      data-testid="quest-editor-scroll"
      layout="size"
      transition={{ layout: { duration: 0.32, ease: [0.25, 1, 0.5, 1] } }}
      className="glass-strong h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <Presence show={refreshWarning}>
        <div
          role="alert"
          className="border-status-warning/45 bg-status-warning/10 text-status-warning m-4 rounded-2xl border px-4 py-3 text-sm sm:m-6 lg:m-8"
        >
          {t("refreshWarning")}
        </div>
      </Presence>
      {content}
    </motion.main>
  );
}
