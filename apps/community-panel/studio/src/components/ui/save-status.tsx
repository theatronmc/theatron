"use client";

import { AlertCircle, Check, CircleDot, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconSwap, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { Badge, type BadgeTone } from "./badge";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

/**
 * Where a piece of work stands relative to the server, in one word.
 *
 * - `saved`   everything on screen is persisted.
 * - `saved-unpublished` persisted, but not on the server yet: `publishHref` links to the Publish page.
 * - `saving`  a write is in flight.
 * - `unsaved` there are local edits no write has taken yet (editors that commit on an explicit Save).
 * - `error`   the last write failed; `onRetry` offers to try again.
 *
 * Autosaving editors move between `saved` → `saving` → `saved | error`; explicit-save editors add
 * `unsaved`. The same four words everywhere is the point: a person who learns this chip in one
 * editor reads every other editor.
 */
export type SaveStatusState = "saved" | "saved-unpublished" | "saving" | "unsaved" | "error";

const TONE: Record<SaveStatusState, BadgeTone> = {
  saved: "success",
  "saved-unpublished": "success",
  saving: "neutral",
  unsaved: "warning",
  error: "danger",
};

// The icon swaps only when the glyph does: `saved` and `saved-unpublished` share the Check.
const ICON = {
  saved: { key: "check", Icon: Check },
  "saved-unpublished": { key: "check", Icon: Check },
  saving: { key: "saving", Icon: LoaderCircle },
  unsaved: { key: "unsaved", Icon: CircleDot },
  error: { key: "error", Icon: AlertCircle },
} as const;

/**
 * The one save indicator. The label swaps and the icon cross-fades on every change; the badge tint
 * eases through `Badge`'s own `transition-colors`. It is a polite live region, so a screen reader hears "Saving…" then "Saved"
 * without the focus moving, and it stays mounted: a live region that appears together with its text
 * is not announced.
 *
 * Put it in the editor's header slot, at the trailing edge beside the editor's own actions. It never
 * hides itself: "Saved" is information, and an indicator that vanishes when everything is fine
 * cannot be told apart from one that broke.
 */
export function SaveStatus({
  status,
  onRetry,
  publishHref,
  label,
  className,
}: Readonly<{
  status: SaveStatusState;
  /** Offered on `error` only. Without it the error shows no button (a conflict has its own recovery). */
  onRetry?: () => void;
  /** The Publish page, offered as "Review and publish" on `saved-unpublished` only. */
  publishHref?: string;
  /** Overrides the wording for the current status (e.g. a more specific error). */
  label?: string;
  className?: string;
}>) {
  const t = useTranslations("UiSaveStatus");
  const { key: iconKey, Icon } = ICON[status];
  const text = label ?? t(status === "saved-unpublished" ? "savedUnpublished" : status);
  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-slot="save-status"
      data-status={status}
      className={cn("inline-flex items-center gap-1", className)}
    >
      <Badge tone={TONE[status]}>
        <IconSwap swapKey={iconKey} className="size-3 [&_svg]:size-3">
          <Icon aria-hidden className={status === "saving" ? "animate-spin motion-reduce:animate-none" : undefined} />
        </IconSwap>
        <TextSwap value={text} />
      </Badge>
      {status === "saved-unpublished" && publishHref ? (
        <Button asChild variant="ghost" size="sm" className="h-control-xs px-2">
          <Link href={publishHref}>{t("reviewAndPublish")}</Link>
        </Button>
      ) : null}
      {status === "error" && onRetry ? (
        <Button type="button" variant="ghost" size="sm" className="h-control-xs px-2" onClick={onRetry}>
          {t("retry")}
        </Button>
      ) : null}
    </span>
  );
}
