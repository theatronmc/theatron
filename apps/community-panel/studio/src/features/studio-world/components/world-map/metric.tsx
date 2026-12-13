"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/utils";

export function Metric({
  label,
  value,
  icon: Icon,
  hint,
  tone = "default",
  size = "lg",
  className,
}: {
  label: string;
  /** Missing values render as an em dash. Zero remains visible. */
  value: number | string | null | undefined;
  icon?: LucideIcon;
  hint?: string;
  tone?: "default" | "accent" | "online" | "muted";
  size?: "lg" | "sm";
  className?: string;
}) {
  const known = value !== null && value !== undefined && value !== "";
  const TONE: Record<string, string> = {
    default: "text-foreground",
    accent: "text-primary",
    online: "text-status-online",
    muted: "text-muted-foreground",
  };
  const valueClass =
    size === "sm"
      ? "text-sm font-medium"
      : "font-mono text-2xl leading-none font-semibold tabular-nums";

  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <div className="text-muted-foreground flex items-center gap-1.5 text-[11px] tracking-wide uppercase">
        {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className={cn(valueClass, known ? TONE[tone] : "text-muted-foreground")}>
          {known ? value : "—"}
        </span>
        {hint && known && (
          <span className="text-muted-foreground text-xs">{hint}</span>
        )}
      </div>
    </div>
  );
}
