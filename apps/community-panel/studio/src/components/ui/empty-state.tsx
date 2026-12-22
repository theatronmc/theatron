"use client";

import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "./button";
import { cn } from "@/components/ui/utils";

export type EmptyStateTone = "neutral" | "create" | "error";

const ICON_TILE_CLASS: Record<EmptyStateTone, string> = {
  error: "bg-destructive/15 text-destructive-text",
  create: "bg-surface-raised text-foreground",
  neutral: "bg-surface-raised text-muted-foreground",
};
export type EmptyStateSize = "inline" | "page";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  onClick,
  onRetry,
  retryLabel,
  tone,
  size = "page",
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
  className?: string;
  "data-testid"?: string;
}>) {
  const t = useTranslations("UiEmptyState");
  const resolved: EmptyStateTone = tone ?? "neutral";
  const inline = size === "inline";

  const content = (
    <>
      {Icon && (
        <span
          data-slot="empty-state-icon"
          className={cn("size-control-md grid shrink-0 place-items-center rounded-sm", ICON_TILE_CLASS[resolved])}
        >
          <Icon className="size-5" aria-hidden />
        </span>
      )}
      <div className="space-y-1">
        <p className="text-body-lg text-foreground">{title}</p>
        {description && <p className="text-body text-muted-foreground mx-auto max-w-md">{description}</p>}
      </div>
      {resolved === "error" && onRetry ? (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel ?? t("retry")}
        </Button>
      ) : null}
      {action}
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
        className={cn(
          "border-border flex w-full flex-col items-center justify-center border-2 border-dashed text-center",
          spacing,
          inline ? "rounded-md" : "rounded-lg",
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
      role={resolved === "error" ? "alert" : undefined}
      className={cn("flex w-full flex-col items-center justify-center text-center", spacing, className)}
    >
      {content}
    </div>
  );
}
