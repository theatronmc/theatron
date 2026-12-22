"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export interface QuestInspectorShellProps {
  open: boolean;
  title: string;
  description: string;
  icon: LucideIcon;
  dirty: boolean;
  applyLabel?: string;
  applyDisabled?: boolean;
  returnFocusTo: HTMLElement | null;
  onApply: () => void;
  onCancel: () => void;
  onExitComplete?: () => void;
  children: ReactNode;
}

export function QuestInspectorShell({
  open,
  title,
  description,
  icon: Icon,
  dirty,
  applyLabel,
  applyDisabled = false,
  returnFocusTo,
  onApply,
  onCancel,
  onExitComplete = () => undefined,
  children,
}: Readonly<QuestInspectorShellProps>) {
  const t = useTranslations("QuestInspectorShell");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const exitCallback = useRef(onExitComplete);
  useEffect(() => {
    exitCallback.current = onExitComplete;
  }, [onExitComplete]);

  useEffect(() => {
    if (open) return;
    const timeout = window.setTimeout(() => exitCallback.current(), 320);
    return () => window.clearTimeout(timeout);
  }, [open]);

  const close = useCallback(() => {
    onCancel();
    window.setTimeout(() => returnFocusTo?.focus(), 0);
  }, [onCancel, returnFocusTo]);
  const requestClose = useCallback(() => {
    if (dirty) setConfirmDiscard(true);
    else close();
  }, [close, dirty]);

  const footer = (
    <div className="mt-auto flex gap-2 p-5">
      <Button type="button" variant="secondary" className="flex-1" onClick={requestClose}>
        {t("cancel")}
      </Button>
      <Button type="button" className="flex-1" disabled={applyDisabled} onClick={onApply}>
        {applyLabel ?? t("apply")}
      </Button>
    </div>
  );

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
      >
        <SheetContent
          data-quest-inspector-sheet="true"
          aria-label={t("panelAria")}
          side="right"
          closeLabel={t("closePanel")}
          onInteractOutside={(event) => {
            event.preventDefault();
            requestClose();
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            requestClose();
          }}
          className="glass-strong w-[min(94vw,42rem)] max-w-none gap-0 border-0 p-0 shadow-none sm:max-w-[42rem] data-[state=open]:duration-[var(--duration-slow)] data-[state=closed]:duration-[var(--duration-medium)]"
        >
          <SheetHeader className="flex-row items-start gap-3 p-5 pr-14">
            <span className="bg-primary/12 text-primary grid size-10 shrink-0 place-items-center rounded-xs">
              <Icon className="size-5" />
            </span>
            <span className="min-w-0">
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription className="mt-1 leading-5">{description}</SheetDescription>
            </span>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
          {footer}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discard")}
        destructive={false}
        onConfirm={close}
      />
    </>
  );
}
