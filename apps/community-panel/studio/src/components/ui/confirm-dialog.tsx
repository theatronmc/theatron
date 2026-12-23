"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "./button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";
import { Input } from "./input";
import { cn } from "@/components/ui/utils";

export const HANDLED_FAILURE = false;

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  consequences,
  consequencesLabel,
  confirmText,
  confirmLabel,
  cancelLabel,
  showCancel = true,
  destructive = true,
  confirmDisabled = false,
  onConfirm,
  alternateAction,
  returnFocus,
  children,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  consequences?: React.ReactNode[];
  consequencesLabel?: string;
  confirmText?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  showCancel?: boolean;
  destructive?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void | boolean | Promise<void | boolean>;
  alternateAction?: {
    label: string;
    onClick: () => void | boolean | Promise<void | boolean>;
  };
  returnFocus?: RefObject<HTMLElement | null>;
  children?: React.ReactNode;
}>) {
  const t = useTranslations("UiConfirmDialog");
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState("");
  const typedId = useId();
  const confirmed = useRef(false);

  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  const typedMatches = !confirmText || typed.trim().toLowerCase() === confirmText.trim().toLowerCase();

  async function confirm(action = onConfirm) {
    setPending(true);
    confirmed.current = true;
    try {
      const close = await action();
      confirmed.current = close !== false;
      if (close !== false) onOpenChange(false);
    } catch (error) {
      confirmed.current = false;
      throw error;
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent
        tone={destructive ? "destructive" : "default"}
        size="md"
        onCloseAutoFocus={(event) => {
          if (!confirmed.current || !returnFocus?.current) return;
          event.preventDefault();
          returnFocus.current.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {consequences?.length || confirmText || children ? (
          <DialogBody className="gap-4">
            {consequences?.length ? (
              <div
                data-slot="confirm-consequences"
                className="bg-surface-raised flex flex-col gap-2 rounded-sm px-4 py-3"
              >
                <p className="text-caption text-muted-foreground">{consequencesLabel ?? t("consequences")}</p>
                <ul className="flex flex-col gap-1.5">
                  {consequences.map((item, index) => (
                    <li key={index} className="text-body flex gap-2.5">
                      <span
                        aria-hidden
                        className={cn(
                          "mt-[7px] size-1.5 shrink-0 rounded-full",
                          destructive ? "bg-destructive-text" : "bg-muted-foreground",
                        )}
                      />
                      <span className="min-w-0">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {children}

            {confirmText ? (
              <div className="flex flex-col gap-2">
                <label htmlFor={typedId} className="text-label">
                  {t.rich("typeToConfirm", {
                    text: confirmText,
                    code: (chunks) => (
                      <code className="text-mono bg-surface-raised rounded-xs px-1.5 py-0.5 break-all">{chunks}</code>
                    ),
                  })}
                </label>
                <Input
                  id={typedId}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && typedMatches && !pending && !confirmDisabled) {
                      event.preventDefault();
                      void confirm();
                    }
                  }}
                  disabled={pending}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  data-testid="confirm-typed-input"
                />
              </div>
            ) : null}
          </DialogBody>
        ) : null}

        <DialogFooter>
          {showCancel ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => onOpenChange(false)}
              className={cn(alternateAction && "sm:mr-auto")}
            >
              {cancelLabel ?? t("cancel")}
            </Button>
          ) : null}
          {alternateAction ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => void confirm(alternateAction.onClick)}
            >
              {alternateAction.label}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            onClick={() => void confirm()}
            loading={pending}
            disabled={confirmDisabled || !typedMatches}
            className="min-w-[120px]"
          >
            {confirmLabel ?? t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
