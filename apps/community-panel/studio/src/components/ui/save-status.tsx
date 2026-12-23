"use client";

import { AlertCircle, Check, CircleDot, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconSwap, TextSwap } from "@apeyron-engineering/shared-components/motion";
import { Badge, type BadgeTone } from "./badge";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

export type SaveStatusState = "saved" | "saved-unpublished" | "saving" | "unsaved" | "error";

const TONE: Record<SaveStatusState, BadgeTone> = {
  saved: "success",
  "saved-unpublished": "success",
  saving: "neutral",
  unsaved: "warning",
  error: "danger",
};

const ICON = {
  saved: { key: "check", Icon: Check },
  "saved-unpublished": { key: "check", Icon: Check },
  saving: { key: "saving", Icon: LoaderCircle },
  unsaved: { key: "unsaved", Icon: CircleDot },
  error: { key: "error", Icon: AlertCircle },
} as const;

export function SaveStatus({
  status,
  onRetry,
  publishHref,
  label,
  compact = false,
  className,
}: Readonly<{
  status: SaveStatusState;
  onRetry?: () => void;
  publishHref?: string;
  label?: string;
  compact?: boolean;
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
      <Badge tone={TONE[status]} className={compact ? "min-w-0 shrink justify-start" : undefined}>
        <IconSwap swapKey={iconKey} className="size-3 [&_svg]:size-3">
          <Icon aria-hidden className={status === "saving" ? "animate-spin motion-reduce:animate-none" : undefined} />
        </IconSwap>
        <TextSwap value={text} className={compact ? "min-w-0 truncate" : undefined} />
      </Badge>
      {status === "saved-unpublished" && publishHref ? (
        <Button asChild variant="ghost" size="sm" className={cn("h-control-xs px-2", compact && "max-xl:hidden")}>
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
