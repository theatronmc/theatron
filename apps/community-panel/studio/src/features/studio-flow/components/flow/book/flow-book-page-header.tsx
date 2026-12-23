"use client";

import { type ReactNode, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronRight, RotateCcw, Save } from "lucide-react";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { SaveStatus } from "@/components/ui/save-status";
import { WorkspaceHeader } from "@/components/ui/workspace-surface";
import { flowBookHeaderActions } from "@/features/studio-flow/components/flow/book/flow-book-header-actions";
import { InlineNameInput } from "@/features/studio-flow/components/flow/book/inline-name-input";
import type { FlowBookState } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";

const TITLE_BOX = "h-8 rounded-none px-0 text-base leading-8 font-semibold md:text-base";

interface FlowBookPageHeaderProps {
  session: FlowBookAuthoringSession;
  state: FlowBookState;
  leading?: ReactNode;
  organizationDisabled: boolean;
  onPrepareEdit: () => Promise<boolean>;
  onCommitEdit: () => Promise<void>;
  onSave: () => Promise<void>;
  onReload: () => void | Promise<void>;
  onRequestDiscardLocal: () => void;
}

export function FlowBookPageHeader({
  session,
  state,
  leading,
  organizationDisabled,
  onPrepareEdit,
  onCommitEdit,
  onSave,
  onReload,
  onRequestDiscardLocal,
}: Readonly<FlowBookPageHeaderProps>) {
  const t = useTranslations("FlowBook");
  const [editingPageTitle, setEditingPageTitle] = useState(false);
  const pageId = state.page?.pageId;
  const entry = state.book?.pages.find((page) => page.id === pageId);
  const chapter = state.book?.chapters.find((candidate) => candidate.id === entry?.chapterId);
  const actions = flowBookHeaderActions(state);
  const { save, reload } = actions;
  const reloadLabel = reload?.latest ? t("header.reloadLatest") : t("header.reload");
  const saveLabel = save?.unit === "structure" ? t("header.saveStructure") : t("header.savePage");
  const commitTitle = (value: string) => {
    if (pageId) session.renamePage(pageId, value);
    setEditingPageTitle(false);
    void onCommitEdit();
  };

  const controls = (
    <>
      <div data-tour="flow-save">
        <SaveStatus
          status={actions.status}
          label={actions.conflict ? t("header.conflict") : undefined}
          onRetry={actions.retry ? () => void onSave() : undefined}
        />
      </div>
      {reload ? (
        <Button
          variant="secondary"
          size="sm"
          aria-label={reloadLabel}
          onClick={() => (reload.confirm ? onRequestDiscardLocal() : void onReload())}
        >
          <RotateCcw /> <span className="hidden sm:inline">{reloadLabel}</span>
        </Button>
      ) : null}
      <Presence show={save !== null} enter="fade">
        <Button size="sm" aria-label={saveLabel} onClick={() => void onSave()} disabled={save?.disabled}>
          <Save /> <span className="hidden sm:inline">{saveLabel}</span>
        </Button>
      </Presence>
    </>
  );

  return (
    <WorkspaceHeader
      className="absolute inset-x-0 top-0 z-20"
      leading={leading}
      actions={state.page || state.dirty || actions.conflict ? controls : undefined}
    >
      {state.page ? (
        <nav aria-label={t("header.breadcrumb")} className="flex min-w-0 items-center gap-2 text-sm">
          <span className="text-muted-foreground hidden shrink-0 sm:inline">{t("header.flow")}</span>
          <ChevronRight className="text-muted-foreground hidden size-3.5 shrink-0 sm:block" aria-hidden />
          <span className="text-muted-foreground hidden max-w-36 truncate sm:inline">
            {chapter?.label ?? t("sidebar.noChapter")}
          </span>
          <ChevronRight className="text-muted-foreground hidden size-3.5 shrink-0 sm:block" aria-hidden />
          {editingPageTitle ? (
            <InlineNameInput
              label={t("header.pageNameLabel")}
              value={entry?.label ?? t("header.untitledPage")}
              disabled={organizationDisabled}
              onRename={(name) => {
                if (pageId) session.renamePage(pageId, name);
              }}
              onFinish={commitTitle}
              className={`${TITLE_BOX} w-64`}
            />
          ) : (
            <button
              type="button"
              aria-label={t("header.renamePageLabel", { name: entry?.label ?? t("header.selectedPage") })}
              className={`${TITLE_BOX} hover:text-primary block min-w-0 cursor-text truncate text-left transition-colors`}
              disabled={organizationDisabled}
              onClick={async () => {
                if (await onPrepareEdit()) setEditingPageTitle(true);
              }}
              title={t("header.clickToRename")}
            >
              {entry?.label ?? t("header.untitledPage")}
            </button>
          )}
        </nav>
      ) : null}
    </WorkspaceHeader>
  );
}
