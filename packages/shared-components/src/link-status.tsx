"use client";

import { useEffect, useRef, useState } from "react";
import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";
import { cn } from "./utils";

export const LINK_STATUS_LABEL: Record<ServerLinkStatus, string> = {
  online: "Online",
  offline: "Offline",
  "never-connected": "Not connected yet",
};

export interface LinkStatusLabels {
  status: Record<ServerLinkStatus, string>;
  justNow: string;
  minutesAgo: (count: number) => string;
  hoursAgo: (count: number) => string;
  daysAgo: (count: number) => string;
}
export const DEFAULT_LINK_STATUS_LABELS: LinkStatusLabels = {
  status: LINK_STATUS_LABEL,
  justNow: "just now",
  minutesAgo: (count) => `${count} min ago`,
  hoursAgo: (count) => `${count} h ago`,
  daysAgo: (count) => `${count} d ago`,
};

const DOT: Record<ServerLinkStatus, string> = {
  online: "bg-status-online",
  offline: "bg-status-offline",
  "never-connected": "bg-status-pending",
};

const TEXT: Record<ServerLinkStatus, string> = {
  online: "text-status-online",
  offline: "text-status-offline",
  "never-connected": "text-status-pending",
};

export function LinkStatusDot({ status, className }: Readonly<{ status: ServerLinkStatus; className?: string }>) {
  // The ring is on the wrapper: an animation with fill on the dot would replace the online dot inline glow for good.
  const previous = useRef(status);
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    if (previous.current === status) return;
    previous.current = status;
    setChanges((count) => count + 1);
  }, [status]);

  return (
    <span
      key={changes}
      className={cn("relative flex size-2 shrink-0 rounded-full", changes > 0 && "animate-pulse-once", className)}
      aria-hidden
    >
      {status === "online" && (
        <span className="bg-status-online absolute inline-flex size-full animate-ping rounded-full opacity-60" />
      )}
      <span
        className={cn("relative inline-flex size-2 rounded-full", DOT[status])}
        style={status === "online" ? { boxShadow: "var(--glow-online)" } : undefined}
      />
    </span>
  );
}

export function LinkStatus({
  status,
  appearance = "text",
  size = appearance === "pill" ? "sm" : "md",
  className,
  label = LINK_STATUS_LABEL[status],
}: Readonly<{
  status: ServerLinkStatus;
  appearance?: "text" | "pill";
  /** `sm` 12px, `md` 14px. */
  size?: "sm" | "md";
  className?: string;
  label?: string;
}>) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 font-medium",
        size === "sm" ? "text-caption" : "text-label",
        appearance === "pill" ? cn("bg-surface-raised rounded-full px-2.5 py-1", TEXT[status]) : "text-foreground",
        className,
      )}
      data-testid={`link-status-${status}`}
    >
      <LinkStatusDot status={status} />
      {label}
    </span>
  );
}

export function relativeTime(iso: string | null, labels: LinkStatusLabels = DEFAULT_LINK_STATUS_LABELS): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;

  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return labels.justNow;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return labels.minutesAgo(minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return labels.hoursAgo(hours);
  return labels.daysAgo(Math.round(hours / 24));
}
