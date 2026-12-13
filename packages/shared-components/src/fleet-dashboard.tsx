"use client";

import {
  cloneElement,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { Slot } from "@radix-ui/react-slot";
import { Activity, Flame, Plus, RefreshCw, Server, Users } from "lucide-react";
import type { ServerLinkStatus } from "@apeyron-engineering/shared-types";
import { Button } from "./button";
import { StatDashboard, type StatItem } from "./stat-card";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import {
  DEFAULT_LINK_STATUS_LABELS,
  LinkStatus,
  relativeTime,
  type LinkStatusLabels,
} from "./link-status";
import { cn } from "./utils";
import { Presence } from "./motion";

/**
 * The fleet's words as data (the shared components hold no catalog): each client passes its own
 * language, and the English defaults render when it passes nothing.
 */
export interface FleetStatLabels {
  playersOnline: string;
  serverOnline: string;
  averageTps: string;
  busiest: string;
}
export const DEFAULT_FLEET_STAT_LABELS: FleetStatLabels = {
  playersOnline: "Players online",
  serverOnline: "Server online",
  averageTps: "Average TPS",
  busiest: "Busiest",
};

export function fleetStatItems(
  stats: {
    playersOnline: number;
    avgTps: number | null;
    busiest: { players: number; name: string } | null;
  },
  online: number,
  total: number,
  labels: FleetStatLabels = DEFAULT_FLEET_STAT_LABELS,
): StatItem[] {
  return [
    {
      icon: Users,
      label: labels.playersOnline,
      value: stats.playersOnline,
    },
    { icon: Server, label: labels.serverOnline, value: `${online}/${total}` },
    {
      icon: Activity,
      label: labels.averageTps,
      value: stats.avgTps ?? "—",
      format: (tps) => tps.toFixed(1),
    },
    {
      icon: Flame,
      label: labels.busiest,
      value: stats.busiest ? stats.busiest.players : "—",
      sub: stats.busiest?.name,
    },
  ];
}

export function FleetDashboard({
  stats,
  extras,
  toolbar,
  children,
}: {
  stats: StatItem[];
  extras?: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      <div className={cn("grid gap-4", extras && "lg:grid-cols-3")}>
        <StatDashboard
          className={cn("lg:min-h-[420px]", extras && "lg:col-span-2")}
          stats={stats}
        />
        {extras && <div className="flex flex-col gap-4">{extras}</div>}
      </div>
      {toolbar}
      <div className="bg-background/40 rounded-[28px] p-4 sm:p-5">
        {children}
      </div>
    </div>
  );
}

export function FleetGrid({ children }: { children: ReactNode }) {
  return (
    <div className="stagger-children grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {children}
    </div>
  );
}

export interface FleetToolbarLabels {
  title: string;
  serverCount: (total: number) => string;
  onlineCount: (online: number) => string;
  refresh: string;
}
export const DEFAULT_FLEET_TOOLBAR_LABELS: FleetToolbarLabels = {
  title: "Your servers",
  serverCount: (total) => `${total} ${total === 1 ? "server" : "servers"}`,
  onlineCount: (online) => `${online} online`,
  refresh: "Refresh",
};

export interface FleetToolbarProps<T extends string> {
  total: number;
  online: number;
  filters: readonly { value: T; label: string; count: number }[];
  value: T;
  onValueChange: (value: T) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  onSound?: (sound: "hover" | "click") => void;
  labels?: FleetToolbarLabels;
}
export function FleetToolbar<T extends string>({
  total,
  online,
  filters,
  value,
  onValueChange,
  onRefresh,
  refreshing,
  onSound,
  labels = DEFAULT_FLEET_TOOLBAR_LABELS,
}: FleetToolbarProps<T>) {
  const change = (next: string) => {
    const option = filters.find((item) => item.value === next);
    if (option) onValueChange(option.value);
  };
  return (
    <div className="flex flex-col flex-wrap items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h2 className="text-2xl font-semibold tracking-tight">
          {labels.title}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {labels.serverCount(total)}
          {/* Appears and leaves with the first and last online server instead of popping; already
              there at first paint, so a loaded page does not play it. */}
          <Presence show={online > 0} as="span" enter="fade" initial={false}>
            <span aria-hidden> · </span>
            <span className="text-status-online whitespace-pre">
              {labels.onlineCount(online)}
            </span>
          </Presence>
        </p>
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
        <Tabs value={value} onValueChange={change} className="hidden sm:block">
          <TabsList>
            {filters.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                disabled={item.count === 0}
                count={item.count}
                onPointerEnter={() => onSound?.("hover")}
                onClick={() => onSound?.("click")}
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Select value={value} onValueChange={change}>
          <SelectTrigger className="min-w-0 flex-1 sm:hidden">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filters.map((item) => (
              <SelectItem
                key={item.value}
                value={item.value}
                disabled={item.count === 0}
              >
                {item.label} · {item.count}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="icon"
          onClick={onRefresh}
          onPointerEnter={() => onSound?.("hover")}
          aria-label={labels.refresh}
          title={labels.refresh}
        >
          <RefreshCw className={refreshing ? "animate-spin" : undefined} />
        </Button>
      </div>
    </div>
  );
}

export interface FleetServerCardLabels {
  deactivated: string;
  players: string;
  since: string;
  seen: string;
  never: string;
  linkStatus: LinkStatusLabels;
}
export const DEFAULT_FLEET_SERVER_CARD_LABELS: FleetServerCardLabels = {
  deactivated: "deactivated",
  players: "Players",
  since: "Since",
  seen: "Seen",
  never: "never",
  linkStatus: DEFAULT_LINK_STATUS_LABELS,
};

export interface FleetServerCardProps {
  name: string;
  active: boolean;
  status: ServerLinkStatus;
  minecraftVersion?: string | null;
  players?: number | null;
  lastSeenAt?: string | null;
  bannerSrc: string;
  index: number;
  /**
   * The card's actions: ONE overflow ("⋯") menu trigger, 44 square (`size-control-md`, the touch floor),
   * never a row of icon buttons: a destructive action must not sit beside a frequent one. Always
   * visible on a phone; from `sm` it fades in on hover or focus and stays while its menu is open.
   */
  actions?: ReactNode;
  badge?: string;
  /** Pass the client's link or button; the card supplies its appearance and contents. */
  navigation: ReactElement<{ children?: ReactNode }>;
  labels?: FleetServerCardLabels;
}
export function FleetServerCard({
  name,
  active,
  status,
  minecraftVersion,
  players,
  lastSeenAt,
  bannerSrc,
  index,
  actions,
  badge,
  navigation,
  labels = DEFAULT_FLEET_SERVER_CARD_LABELS,
}: FleetServerCardProps) {
  const content = (
    <>
      <div className="relative h-24 w-full shrink-0 overflow-hidden">
        <img
          src={bannerSrc}
          alt=""
          className="h-full w-full object-cover transition-transform duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)] group-hover:scale-[1.05]"
        />
        <div className="from-surface absolute inset-0 bg-gradient-to-t to-transparent to-60%" />
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5 pt-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-base font-semibold">{name}</span>
            {!active && (
              <span className="text-status-offline shrink-0 text-[11px] font-medium">
                {labels.deactivated}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {badge && (
              <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">
                {badge}
              </span>
            )}
            <LinkStatus
              appearance="pill"
              status={status}
              label={labels.linkStatus.status[status]}
            />
          </div>
        </div>
        <div className="border-border mt-auto grid grid-cols-3 gap-3 border-t pt-3 text-sm">
          <FleetStat label="Minecraft" value={minecraftVersion ?? "—"} />
          <FleetStat
            label={labels.players}
            value={
              status === "online" && players != null ? String(players) : "—"
            }
            tone={status === "online" && players ? "online" : "default"}
          />
          <FleetStat
            label={status === "online" ? labels.since : labels.seen}
            value={
              relativeTime(lastSeenAt ?? null, labels.linkStatus) ??
              labels.never
            }
          />
        </div>
      </div>
    </>
  );
  return (
    <div
      style={{ "--stagger-index": index } as CSSProperties}
      className="group relative"
    >
      {actions && (
        <div className="absolute top-3 right-3 z-10 flex gap-1.5 opacity-100 transition-opacity duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 sm:has-[[aria-expanded=true]]:opacity-100">
          {actions}
        </div>
      )}
      <Slot className="glass flex flex-col overflow-hidden rounded-[28px] text-left w-full">
        {cloneElement(navigation, {}, content)}
      </Slot>
    </div>
  );
}
function FleetStat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "online";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-[11px] tracking-wide uppercase">
        {label}
      </span>
      <span
        className={cn(
          "truncate font-mono text-sm tabular-nums",
          tone === "online" ? "text-status-online" : "text-foreground",
        )}
        title={value}
      >
        {value}
      </span>
    </div>
  );
}

export function NewServerCard({
  label = "New server",
  onClick,
  onPointerEnter,
  disabled,
  lockContent,
  title,
  index,
}: {
  /** Its place in the grid's `stagger-children` entrance: the tile arrives after the cards. */
  index?: number;
  label?: string;
  onClick?: () => void;
  onPointerEnter?: () => void;
  disabled?: boolean;
  lockContent?: ReactNode;
  title?: string;
}) {
  if (lockContent)
    return (
      <div
        data-testid="create-server-card"
        title={title}
        style={{ "--stagger-index": index } as CSSProperties}
        className="bg-surface/60 border-border flex min-h-[196px] cursor-not-allowed flex-col items-center justify-center rounded-[28px] border border-dashed p-4"
      >
        {lockContent}
      </div>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      disabled={disabled}
      title={title}
      data-testid="create-server-card"
      style={{ "--stagger-index": index } as CSSProperties}
      className="bg-surface text-muted-foreground hover:bg-surface-raised hover:text-foreground flex min-h-[196px] flex-col items-center justify-center gap-2 rounded-[28px] p-4 text-center transition-colors duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)] disabled:pointer-events-none disabled:opacity-50"
    >
      <Plus className="size-6" />
      <span className="text-sm font-medium">{label}</span>
    </button>
  );
}
