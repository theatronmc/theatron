import type { LucideIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { NumberSubtle, SkeletonReveal } from "./motion";
import { cn } from "./utils";

/** Value colour. The default is lime; explicit tones distinguish status and attention. */
export type StatTone = "default" | "accent" | "online" | "warning" | "danger" | "muted";

const VALUE_TONE: Record<StatTone, string> = {
  default: "text-foreground",
  accent: "text-primary",
  online: "text-status-online",
  warning: "text-status-warning",
  danger: "text-destructive-text",
  muted: "text-muted-foreground",
};

/** One metric's worth of data — what a {@link StatCard} needs, minus how it is laid out. */
export interface StatItem {
  icon: LucideIcon;
  label: string;
  /** A number changes digit by digit when it updates; a string (`2/3`, `—`) is shown as it is. */
  value: string | number;
  /** How a numeric `value` is written. Defaults to `String`; mind the locale if you group digits. */
  format?: (n: number) => string;
  sub?: string;
  /** A live pulse dot beside the label — for a "right now" number like players online. */
  pulse?: boolean;
  tone?: StatTone;
  /** The value is on its way: a skeleton takes its place and the card is `aria-busy`. */
  loading?: boolean;
  /** Makes the whole card a link (an attention tile that opens the filtered list). */
  href?: string;
  className?: string;
}

/**
 * THE CRUSCOTTO — a faint panel holding a grid of {@link StatCard}s, driven by data.
 *
 * Reused as-is by both the fleet home and the single-server page: each passes its own `stats`
 * array and the block renders the same way. The panel fill matches the "Your servers" container
 * so the two read as one system. Grid, min-height and column span are left to the caller via
 * `className` — the fleet wants `lg:col-span-2 min-h-[420px]`, the server page may want
 * something else.
 *
 * `linkAs` is the link element used by cards that carry an `href` (default `<a>`): the web app
 * passes its router's `Link` so a KPI tile navigates client-side.
 */
export function StatDashboard({
  stats,
  className,
  linkAs,
  children,
}: {
  stats: StatItem[];
  className?: string;
  linkAs?: StatLinkComponent;
  /** Extra grid cells after the cards — e.g. a full-width `sm:col-span-2` row. */
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        // One column on a phone, two from `sm` up — the cards stack rather than squash.
        "bg-background/40 grid grid-cols-1 gap-4 rounded-[28px] p-4 sm:grid-cols-2 sm:p-5",
        className,
      )}
    >
      {stats.map((stat) => (
        <StatCard key={stat.label} linkAs={linkAs} {...stat} />
      ))}
      {children}
    </div>
  );
}

export type StatLinkComponent = ComponentType<{
  href: string;
  className?: string;
  "aria-busy"?: boolean;
  children?: ReactNode;
}>;

/**
 * ONE metric — an overline label with its icon, a big tabular value, and an optional sub-line.
 *
 * Atomic and context-free ON PURPOSE: the fleet home composes four of these into its dashboard,
 * and the single-server page reuses the very same card with its own numbers. Only the grid
 * around it and the data change between the two — the card does not know which page it is on.
 *
 * The fill is `glass` so it reads as a raised tile over whatever container holds it. Shape is a
 * stat tile: 16 radius, 20 inset. The value and optional detail sit at the bottom of the tile.
 */
export function StatCard({
  icon: Icon,
  label,
  value,
  format = String,
  sub,
  pulse = false,
  tone = "accent",
  loading = false,
  href,
  linkAs,
  className,
}: StatItem & { linkAs?: StatLinkComponent }) {
  const classes = cn(
    "glass flex flex-col justify-between gap-4 rounded-md p-5",
    href &&
      "hover:[background:color-mix(in_oklch,var(--glass-bg),white_8%)] transition-colors",
    className,
  );
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
          {pulse && (
            <span className="relative flex size-2 shrink-0" aria-hidden>
              <span className="bg-status-online absolute inline-flex size-full animate-ping rounded-full opacity-60" />
              <span className="bg-status-online relative inline-flex size-2 rounded-full" />
            </span>
          )}
          {label}
        </span>
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      </div>
      {/* The skeleton gives way to the value and its caption in one cross-fade; the card is
          `aria-busy` meanwhile. Children are not rendered while loading. */}
      <SkeletonReveal
        loading={loading}
        className="min-w-0"
        skeleton={
          <>
            <div className="bg-surface-raised h-12 w-28 rounded-md" />
            {sub && <div className="mt-1 min-h-5" />}
          </>
        }
      >
        <div
          className={cn(
            "text-5xl font-semibold tabular-nums",
            typeof value === "string" && "truncate",
            VALUE_TONE[tone],
          )}
        >
          {typeof value === "number" ? (
            <NumberSubtle value={value} format={format} />
          ) : (
            value
          )}
        </div>
        {sub && (
          <div className="text-muted-foreground mt-1 min-h-5 truncate text-sm" title={sub}>
            {sub}
          </div>
        )}
      </SkeletonReveal>
    </>
  );

  if (href) {
    const Link = linkAs ?? "a";
    return (
      <Link
        href={href}
        className={classes}
        aria-busy={loading || undefined}
      >
        {body}
      </Link>
    );
  }
  return (
    <div className={classes} aria-busy={loading || undefined}>
      {body}
    </div>
  );
}
