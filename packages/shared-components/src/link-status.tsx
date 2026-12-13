"use client";

import { useEffect, useRef, useState } from "react";
import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";
import { cn } from "./utils";

/**
 * How a server's link reads on screen. One definition, because the hero and the cards must
 * never disagree about what "offline" looks like.
 *
 * THE THREE STATES ARE NOT A BOOLEAN AND MUST NOT BE COLLAPSED INTO ONE.
 * `shared-types/gateway.ts` says it and it is worth repeating at the render site:
 * `never-connected` means the operator has not finished installing, `offline` means they
 * installed it and something broke. Those need different colours and different words because
 * they need different actions — and TTFCS (ADR-0022) is measured from the first transition
 * out of `never-connected`. A UI that shows both as a grey dot destroys that measurement.
 *
 * So `never-connected` is deliberately NEUTRAL, not a warning: nothing is wrong yet.
 */
export const LINK_STATUS_LABEL: Record<ServerLinkStatus, string> = {
  online: "Online",
  offline: "Offline",
  "never-connected": "Not connected yet",
};

/**
 * Everything this module says, as data: a client in another language passes its own. The
 * defaults are the English copy, so a caller that passes nothing renders as it always did.
 */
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

export function LinkStatusDot({
  status,
  className,
}: {
  status: ServerLinkStatus;
  className?: string;
}) {
  // A state that CHANGED while the dot is on screen (offline to online) rings once; mounting in a
  // state is not a change, so a list of cards does not ring on load. The ring is on the wrapper:
  // an animation on the dot would, with its fill, replace the online dot's inline glow for good.
  const previous = useRef(status);
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    if (previous.current === status) return;
    previous.current = status;
    setChanges((count) => count + 1);
  }, [status]);

  return (
    <span
      // Re-keyed per change so a second change replays the ring instead of continuing the first.
      key={changes}
      className={cn("relative flex size-2 shrink-0 rounded-full", changes > 0 && "animate-pulse-once", className)}
      aria-hidden
    >
      {/*
       * The ping is ONLY on `online`. An animation on a dead server reads as activity, which
       * is the one thing it must not say — and `prefers-reduced-motion` kills it globally
       * from `globals.css`, so this needs no second opt-out here.
       */}
      {status === "online" && (
        <span className="bg-status-online absolute inline-flex size-full animate-ping rounded-full opacity-60" />
      )}
      <span
        className={cn("relative inline-flex size-2 rounded-full", DOT[status])}
        style={
          status === "online" ? { boxShadow: "var(--glow-online)" } : undefined
        }
      />
    </span>
  );
}

/**
 * The link state as a word with its dot — the ONE component for it, in two appearances:
 *
 *   text  dot + word in the body colour. For a table cell or a header line, where a border
 *         around every row of a column would stop the eye reading the words. Default size 14.
 *   pill  the same on a raised pill, the word in the status colour. For a card, where the state
 *         is a label in its own right. Default size 12.
 *
 * `size` overrides the default for either. The dot, its ping (online only) and the colours are
 * shared, so the table and the cards can never disagree about what "offline" looks like.
 */
export function LinkStatus({
  status,
  appearance = "text",
  size = appearance === "pill" ? "sm" : "md",
  className,
  label = LINK_STATUS_LABEL[status],
}: {
  status: ServerLinkStatus;
  appearance?: "text" | "pill";
  /** `sm` 12px, `md` 14px. */
  size?: "sm" | "md";
  className?: string;
  /** The status word in the reader's language. */
  label?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 font-medium",
        size === "sm" ? "text-caption" : "text-label",
        appearance === "pill"
          ? cn("bg-surface-raised rounded-full px-2.5 py-1", TEXT[status])
          : "text-foreground",
        className,
      )}
      data-testid={`link-status-${status}`}
    >
      <LinkStatusDot status={status} />
      {label}
    </span>
  );
}

/**
 * "2 min ago". Relative, because the absolute timestamp of a heartbeat is noise — what an
 * operator reads this for is "is it current", and a duration answers that without arithmetic.
 * The exact instant stays in the `title` for when someone genuinely needs it.
 */
export function relativeTime(
  iso: string | null,
  labels: LinkStatusLabels = DEFAULT_LINK_STATUS_LABELS,
): string | null {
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
