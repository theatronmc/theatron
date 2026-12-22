"use client";

import { useEffect, useId, useState } from "react";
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

/** What `onConfirm` returns after a failure that was already reported, to keep the dialog open. */
export const HANDLED_FAILURE = false;

/**
 * "Are you sure?" — as a dialog, because two screens were asking with `window.confirm()`.
 *
 * ## Why the native one had to go
 *
 * `confirm()` renders the BROWSER's chrome, not the product's: a light-grey OS box with the
 * origin printed above it, in the middle of a dark interface. That is not only ugly, it is
 * the one moment in the app where a user is asked to authorise something destructive and the
 * surface asking them looks nothing like the thing they were using. It is also unstyleable,
 * untranslatable beyond the button labels, blocks the whole thread, and is silently
 * suppressed by some browsers when it fires outside a user gesture — a delete that "did
 * nothing" with no error anywhere.
 *
 * ## Not a replacement for a purpose-built dialog
 *
 * Deleting a server has its own dialog because it has its own consequences to explain
 * (cascades, the difference from deactivating). This is for the cases where the whole
 * question genuinely is "sure?" — an item, a coin — and where inventing a fourth bespoke
 * dialog would be ceremony.
 *
 * ## When the question is "sure?" and when it is "really?"
 *
 * `consequences` lists what the action will remove, one line each, in a tinted block under the
 * description: the person decides on the cost, not on a verb. `confirmText` goes further for the
 * irreversible ones: the confirm button stays disabled until the person has typed that text (a name,
 * an email, "DELETE"), so a stray Enter or a double click cannot delete an account. Both are optional;
 * a plain "sure?" is still just a title and two buttons.
 *
 * `destructive` sets the dialog's `tone`: a warning icon and the destructive-text accent on the title
 * (drawn by `DialogTitle`), and the destructive fill on the confirm button.
 *
 * `pending` is held here rather than by the caller so the confirm button can disable itself
 * for the round-trip: a destructive action that stays clickable while it is running is how
 * you get two deletes and a 404 toast for the second.
 */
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
  children,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** What will be lost, one entry per line. */
  consequences?: React.ReactNode[];
  /** Heading of the consequences block. Defaults to "What will be lost". */
  consequencesLabel?: string;
  /** Typed confirmation: the confirm button stays disabled until this text is typed (case-insensitive). */
  confirmText?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  showCancel?: boolean;
  destructive?: boolean;
  /** Holds the confirm button while what it would act on is still being read, or was refused. */
  confirmDisabled?: boolean;
  /** Awaited. Return `HANDLED_FAILURE` to keep the dialog open after a handled failure. */
  onConfirm: () => void | boolean | Promise<void | boolean>;
  alternateAction?: {
    label: string;
    onClick: () => void | boolean | Promise<void | boolean>;
  };
  /** Extra content under the consequences, e.g. an optional reason field. */
  children?: React.ReactNode;
}>) {
  const t = useTranslations("UiConfirmDialog");
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState("");
  const typedId = useId();

  // A reopened dialog starts blank: a typed name from the last time must not pre-arm the button.
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  const typedMatches = !confirmText || typed.trim().toLowerCase() === confirmText.trim().toLowerCase();

  async function confirm(action = onConfirm) {
    setPending(true);
    try {
      const close = await action();
      if (close !== false) onOpenChange(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent tone={destructive ? "destructive" : "default"} size="md">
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
