"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { RotateCcw, Save, Trash2 } from "lucide-react";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveStatus, type SaveStatusState } from "@/components/ui/save-status";
import { focusOnMount } from "@/lib/focus-on-mount";
import type { FlowBookState } from "@/features/studio-flow/components/flow/book/flow-book-workspace-props";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";

interface FlowBookPageHeaderProps {
  session: FlowBookAuthoringSession;
  state: FlowBookState;
  selectedPageId: string | null;
  pageLabel: string | undefined;
  organizationDisabled: boolean;
  saveStatus: SaveStatusState;
  conflicted: boolean;
  onPrepareEdit: () => Promise<boolean>;
  onCommitEdit: () => Promise<void>;
  onDeletePage: () => void;
  onSave: () => Promise<void>;
  onReload: () => void | Promise<void>;
  onRequestDiscardLocal: () => void;
}

export function FlowBookPageHeader({
  session,
  state,
  selectedPageId,
  pageLabel,
  organizationDisabled,
  saveStatus,
  conflicted,
  onPrepareEdit,
  onCommitEdit,
  onDeletePage,
  onSave,
  onReload,
  onRequestDiscardLocal,
}: Readonly<FlowBookPageHeaderProps>) {
  const t = useTranslations("FlowBook");
  const [editingPageTitle, setEditingPageTitle] = useState(false);
  const hasLocalChanges = state.dirty;

  return (
    <header className="bg-surface-raised flex h-14 shrink-0 items-center justify-between gap-4 px-4 sm:px-5">
      <div className="min-w-0">
        <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">{t("header.page")}</p>
        {editingPageTitle ? (
          <Input
            ref={focusOnMount}
            aria-label={t("header.pageNameLabel")}
            value={pageLabel ?? t("header.untitledPage")}
            maxLength={160}
            disabled={organizationDisabled}
            onInput={(event) => {
              if (selectedPageId) session.renamePage(selectedPageId, event.currentTarget.value);
            }}
            onBlur={(event) => {
              if (selectedPageId) session.renamePage(selectedPageId, event.currentTarget.value.trim());
              setEditingPageTitle(false);
              void onCommitEdit();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") event.currentTarget.blur();
            }}
            className="h-8 min-w-40 border-x-0 border-t-0 bg-transparent px-0 text-base font-semibold shadow-none focus-visible:border-primary focus-visible:ring-0"
          />
        ) : (
          <button
            type="button"
            aria-label={t("header.renamePageLabel", { name: pageLabel ?? t("header.selectedPage") })}
            className="block max-w-[45vw] cursor-text truncate text-left text-base font-semibold transition-colors hover:text-primary"
            disabled={organizationDisabled}
            onClick={async () => {
              if (await onPrepareEdit()) setEditingPageTitle(true);
            }}
            title={t("header.clickToRename")}
          >
            {pageLabel ?? t("header.untitledPage")}
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div data-tour="flow-save">
          <SaveStatus
            status={saveStatus}
            label={saveStatus === "error" && conflicted ? t("header.conflict") : undefined}
            onRetry={conflicted ? undefined : () => void onSave()}
          />
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("header.deletePageLabel", { name: pageLabel ?? t("header.selectedPage") })}
          onClick={onDeletePage}
          disabled={organizationDisabled}
        >
          <Trash2 />
        </Button>
        {(!hasLocalChanges || conflicted) && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => (hasLocalChanges ? onRequestDiscardLocal() : void onReload())}
            disabled={state.saving}
          >
            <RotateCcw />{" "}
            <span className="hidden sm:inline">{conflicted ? t("header.reloadLatest") : t("header.reload")}</span>
          </Button>
        )}
        <Presence show={state.dirty} enter="fade">
          <Button size="sm" onClick={() => void onSave()} disabled={state.saving || state.lifecycle === "conflicted"}>
            <Save />{" "}
            <span className="hidden sm:inline">
              {state.dirtyUnit === "page" ? t("header.savePage") : t("header.saveStructure")}
            </span>
          </Button>
        </Presence>
      </div>
    </header>
  );
}
