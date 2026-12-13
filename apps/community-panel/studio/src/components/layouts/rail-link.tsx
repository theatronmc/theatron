"use client";

import {
  NotificationBadge,
  NumberSubtle,
} from "@apeyron-engineering/shared-components/motion";
import { RailItem } from "@/components/ui/sidebar-rail";
import { useId } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/navigation/guarded-link";
import { ComingSoonBadge } from "@/components/ui/coming-soon-badge";
import { useSound } from "@/components/ui/sound";
import { cn } from "@/components/ui/utils";
import type { RailStatus } from "@/lib/server-rail-status";

/**
 * A VISIBLE but INERT nav entry for a coming-soon feature — no navigation, no hover affordance,
 * just the label and the badge that says why. Not a `<Link>`, so a click does nothing. Shared
 * by the desktop rail and the mobile bottom bar (`variant`) so the two cannot drift.
 */
export function ComingSoonNavEntry({
  icon: Icon,
  label,
  variant,
}: {
  icon: LucideIcon;
  label: string;
  variant: "rail" | "bar";
}) {
  const t = useTranslations("ComingSoon");
  const rail = variant === "rail";
  return (
    <div
      aria-disabled="true"
      title={t("badge")}
      className={cn(
        "text-muted-foreground/50 flex cursor-not-allowed flex-col items-center",
        rail
          ? "w-full gap-1.5 rounded-md px-1 py-3.5"
          : "flex-1 justify-center gap-1 py-3",
      )}
    >
      <Icon
        className={cn("shrink-0", rail ? "size-7" : "size-5")}
        aria-hidden
      />
      <span
        className={cn(
          "font-medium tracking-tight",
          rail ? "w-full text-center text-[13px] leading-tight" : "text-[10px]",
        )}
      >
        {label}
      </span>
      <ComingSoonBadge className={rail ? "mt-0.5" : "px-1 py-0 text-[8px]"} />
    </div>
  );
}

/**
 * The count in a bubble, cart-style, as a `NotificationBadge`: it slides in when the count turns
 * positive and closes when it returns to 0, so render it ALWAYS (a `count` of 0 is hidden, not
 * absent) or the exit never plays. `className` anchors the badge on its trigger, `dotClassName`
 * sizes the bubble; a count above `max` reads `max+`. The trigger names itself by the count (its
 * `aria-label`); the digits only repeat it.
 */
export function CountBubble({
  count,
  max = 9,
  className,
  dotClassName,
}: {
  count: number;
  max?: number;
  className?: string;
  dotClassName?: string;
}) {
  return (
    <NotificationBadge show={count > 0} className={className}>
      {count > 0 ? (
        <span
          aria-hidden
          className={cn(
            "bg-primary text-primary-foreground block min-w-5 rounded-full px-1 text-center text-[11px] leading-5 font-bold tabular-nums",
            dotClassName,
          )}
        >
          <NumberSubtle value={count} format={(n) => (n > max ? `${max}+` : String(n))} />
        </span>
      ) : null}
    </NotificationBadge>
  );
}

/** The status dot (`indicator`) as a `NotificationBadge`, so it slides in and closes instead of popping. */
function StatusDot({
  indicator,
}: {
  indicator: RailStatus["indicator"];
}) {
  return (
    <NotificationBadge show={!!indicator} className="-top-1 -right-1">
      {indicator ? (
        <span
          aria-hidden
          className={cn(
            "block size-2 rounded-full",
            indicator.tone === "warning" ? "bg-status-warning" : "bg-primary",
          )}
        />
      ) : null}
    </NotificationBadge>
  );
}

export function RailLink({
  href,
  label,
  icon,
  active,
  comingSoon = false,
  status = {},
  tourTarget,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  /** A not-yet-available feature: shown, badged, and NOT a link (§ non-clickable). */
  comingSoon?: boolean;
  status?: RailStatus;
  /** The `data-tour` value a Guided Tour points at. */
  tourTarget?: string;
}) {
  const { play } = useSound();

  if (comingSoon)
    return <ComingSoonNavEntry icon={icon} label={label} variant="rail" />;

  const { badge, indicator } = status;
  return (
    <RailItem
      icon={status.busy ? Loader2 : icon}
      iconClassName={status.busy ? "animate-spin motion-reduce:animate-none" : undefined}
      label={status.label ?? label}
      active={active}
      tone={status.tone}
      indicator={!!indicator}
      indicatorTone={indicator?.tone}
      indicatorLabel={indicator?.label}
      iconBadge={<CountBubble count={badge?.count ?? 0} className="right-auto -top-1.5 left-5" />}
      asChild
    >
      <Link
        href={href}
        aria-label={badge?.label}
        data-tour={tourTarget}
        onPointerEnter={() => play("hover")}
        onClick={() => play("click")}
      />
    </RailItem>
  );
}

/** One entry of the mobile bar; the dot's meaning is a description, like the desktop rail's. */
export function BottomBarLink({
  href,
  label,
  icon: Icon,
  active,
  status,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  status: RailStatus;
}) {
  const { play } = useSound();
  const indicatorId = useId();
  const { badge, indicator } = status;
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={badge?.label}
      aria-describedby={indicator ? indicatorId : undefined}
      onPointerEnter={() => play("hover")}
      onClick={() => play("click")}
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-1 py-3",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        active
          ? "text-primary"
          : status.tone === "warning"
            ? "text-status-warning"
            : status.tone === "destructive"
              ? "text-destructive-text"
              : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span className="relative">
        {status.busy ? (
          <Loader2 className="size-5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <Icon className="size-5 shrink-0" aria-hidden />
        )}
        <StatusDot indicator={indicator} />
        {indicator && (
          <span id={indicatorId} hidden>
            {indicator.label}
          </span>
        )}
        <CountBubble
          count={badge?.count ?? 0}
          className="right-auto -top-2 left-3"
          dotClassName="h-4 min-w-4 text-[10px] leading-4"
        />
      </span>
      <span className="text-[10px] font-medium tracking-tight">
        {status.label ?? label}
      </span>
    </Link>
  );
}
