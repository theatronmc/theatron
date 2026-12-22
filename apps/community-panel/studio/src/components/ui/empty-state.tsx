"use client";

import { CircleAlert, Hourglass, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconSwap, SuccessCheck } from "@apeyron-engineering/shared-components/motion";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

export type EmptyStateTone = "neutral" | "create" | "info" | "success" | "progress" | "warning" | "error";
export type EmptyStateSize = "inline" | "page";

interface ToneRecord {
  disc: string;
  glyph?: LucideIcon;
  role?: "status" | "alert";
  retry?: true;
  panel?: true;
  motion?: "check" | "arc";
}

const TONES: Record<EmptyStateTone, ToneRecord> = {
  neutral: { disc: "bg-surface-raised text-muted-foreground" },
  create: { disc: "bg-surface-raised text-foreground" },
  info: { disc: "bg-status-info/15 text-status-info", glyph: Info, panel: true },
  success: { disc: "bg-status-online/15 text-status-online", role: "status", panel: true, motion: "check" },
  progress: {
    disc: "bg-status-info/15 text-status-info",
    glyph: Hourglass,
    role: "status",
    panel: true,
    motion: "arc",
  },
  warning: {
    disc: "bg-status-warning/15 text-status-warning",
    glyph: TriangleAlert,
    role: "status",
    retry: true,
    panel: true,
  },
  error: {
    disc: "bg-destructive/15 text-destructive-text",
    glyph: CircleAlert,
    role: "alert",
    retry: true,
    panel: true,
  },
};

export function EmptyState({
  icon,
  title,
  description,
  action,
  onClick,
  onRetry,
  retryLabel,
  tone,
  size = "page",
  fill = false,
  variant,
  className,
  "data-testid": testId,
}: Readonly<{
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  onClick?: () => void;
  onRetry?: () => void;
  retryLabel?: string;
  tone?: EmptyStateTone;
  size?: EmptyStateSize;
  fill?: boolean;
  variant?: "create" | "muted";
  className?: string;
  "data-testid"?: string;
}>) {
  const t = useTranslations("UiEmptyState");
  const resolved: EmptyStateTone = tone ?? (variant === "create" ? "create" : "neutral");
  const record = TONES[resolved];
  const inline = size === "inline";
  const panel = !inline && Boolean(record.panel);
  const filling = fill && !inline;

  const text = (
    <div className="space-y-1">
      <p className="text-body-lg text-foreground">{title}</p>
      {description && <p className="text-body text-muted-foreground mx-auto max-w-md text-balance">{description}</p>}
    </div>
  );
  const retry =
    record.retry && onRetry ? (
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        {retryLabel ?? t("retry")}
      </Button>
    ) : null;

  const content = (
    <>
      <StateDisc record={record} tone={resolved} icon={icon} large={panel} />
      <div
        key={`${title}\u0000${description ?? ""}`}
        className={cn("flex flex-col items-center", inline ? "gap-3" : "gap-4", panel && "animate-rise-in")}
      >
        {text}
        {retry}
        {action}
      </div>
    </>
  );

  const spacing = inline ? "gap-3 px-6 py-8" : "gap-4 px-6 py-16";

  if (resolved === "create") {
    const Comp = onClick ? "button" : "div";
    return (
      <Comp
        type={onClick ? "button" : undefined}
        onClick={onClick}
        data-testid={testId}
        data-tone="create"
        data-size={size}
        data-fill={filling ? "page" : undefined}
        className={cn(
          "border-border flex w-full flex-col items-center justify-center border-2 border-dashed text-center",
          spacing,
          inline ? "rounded-md" : "rounded-lg",
          filling && "flex-1",
          "transition-colors duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
          onClick && "hover:border-primary hover:bg-surface cursor-pointer",
          className,
        )}
      >
        {content}
      </Comp>
    );
  }

  return (
    <div
      data-testid={testId}
      data-tone={resolved}
      data-size={size}
      data-fill={filling ? "page" : undefined}
      role={record.role}
      className={cn(
        "flex w-full flex-col items-center justify-center text-center",
        panel ? "px-0 py-8" : spacing,
        filling && "flex-1",
        className,
      )}
    >
      {panel ? (
        <div
          data-slot="empty-state-panel"
          className="glass animate-rise-in flex w-full max-w-lg flex-col items-center gap-4 rounded-lg px-6 py-10 sm:px-10"
        >
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  );
}

// SuccessCheck's drawing sits inside a 48-unit box with wide margins, so it is drawn larger than the glyph it replaces.
const CHECK_SIZE_TO_MATCH_ICON_WEIGHT = { large: 32, default: 28 } as const;

function StateDisc({
  record,
  tone,
  icon,
  large,
}: Readonly<{ record: ToneRecord; tone: EmptyStateTone; icon?: LucideIcon; large: boolean }>) {
  const Icon = icon ?? record.glyph;
  const check = record.motion === "check" && !icon;
  if (!Icon && !check) return null;
  const glyph = large ? "size-6" : "size-5";
  const key = check ? "check" : `${tone}:${Icon?.displayName ?? Icon?.name ?? ""}`;
  let glyphNode: React.ReactNode = null;
  if (check)
    glyphNode = (
      <SuccessCheck size={large ? CHECK_SIZE_TO_MATCH_ICON_WEIGHT.large : CHECK_SIZE_TO_MATCH_ICON_WEIGHT.default} />
    );
  else if (Icon) glyphNode = <Icon className={glyph} />;
  return (
    <span
      data-slot="empty-state-icon"
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full",
        "transition-colors duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
        large ? "size-control-lg" : "size-control-md",
        record.disc,
      )}
    >
      {record.motion === "arc" ? (
        <span
          data-slot="empty-state-progress"
          className="absolute -inset-1 animate-spin rounded-full border-2 border-transparent border-t-current motion-reduce:animate-none"
        />
      ) : null}
      <IconSwap swapKey={key}>{glyphNode}</IconSwap>
    </span>
  );
}
