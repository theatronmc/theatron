"use client";

import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";

export function Panel({
  icon: Icon,
  title,
  badge,
  actions,
  className,
  bodyClassName,
  bare = false,
  collapsible = false,
  defaultOpen = true,
  children,
}: {
  icon: LucideIcon;
  title: string;
  badge?: string;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Hide the card surface and body padding when embedded in another card. */
  bare?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const headerContents = (
    <>
      <span className="bg-primary/15 text-primary flex size-6 shrink-0 items-center justify-center rounded-full">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <h2 className="flex-1 truncate text-[11px] font-semibold tracking-[0.16em] uppercase">
        {title}
      </h2>
      {badge ? (
        <span className="bg-surface-raised text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[10px]">
          {badge}
        </span>
      ) : null}
      {actions}
      {collapsible ? <CollapsibleChevron open={open} className="text-muted-foreground shrink-0" /> : null}
    </>
  );
  const headerClassName = cn(
    "flex w-full shrink-0 items-center gap-2 text-left",
    bare ? "pb-2" : "border-border border-b px-3 py-2.5",
  );

  return (
    <section
      className={cn(
        "flex min-h-0 flex-col",
        bare ? "" : "border-border glass border",
        className,
      )}
    >
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className={headerClassName}
        >
          {headerContents}
        </button>
      ) : (
        <header className={headerClassName}>{headerContents}</header>
      )}
      {collapsible ? (
        <Collapsible open={open} innerClassName={cn(bare ? "" : "p-3", bodyClassName)}>
          {children}
        </Collapsible>
      ) : (
        <div className={cn("min-h-0 flex-1 overflow-y-auto", bare ? "" : "p-3", bodyClassName)}>
          {children}
        </div>
      )}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-[10px]">{hint}</span> : null}
    </div>
  );
}

export function ToggleRow({
  label,
  hint,
  disabled,
  children,
}: {
  label: string;
  hint?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 py-1.5",
        disabled && "opacity-50",
      )}
    >
      <div className="min-w-0">
        <p className="truncate text-xs">{label}</p>
        {hint ? <p className="text-muted-foreground truncate text-[10px]">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  columns,
}: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
  /** Use multiple rows when options need more room. */
  columns?: number;
}) {
  return (
    <div
      className={cn("bg-surface-raised gap-0.5 rounded-full p-1", columns ? "grid" : "flex")}
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            title={o.title ?? o.label}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "min-w-0 flex-1 truncate rounded-full px-2 py-1.5 text-center text-[11px] font-medium",
              "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Meter({
  label,
  value,
  max,
  display,
  icon: Icon,
  tone = "primary",
}: {
  label: string;
  value: number;
  max: number;
  /** Defaults to `value/max`. */
  display?: string;
  icon?: LucideIcon;
  tone?: "primary" | "online" | "warning";
}) {
  const pct = max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        {Icon ? <Icon className="text-muted-foreground size-3" aria-hidden /> : null}
        <span className="text-muted-foreground flex-1 text-[10px] tracking-[0.14em] uppercase">
          {label}
        </span>
        <span className="font-mono text-[11px]">{display ?? `${value}/${max}`}</span>
      </div>
      <div className="bg-surface-raised h-2.5 w-full overflow-hidden rounded-full">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
            tone === "primary" && "bg-primary",
            tone === "online" && "bg-status-online",
            tone === "warning" && "bg-status-warning",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2 py-1">
      <Icon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="text-muted-foreground text-[10px] tracking-[0.12em] uppercase">{label}</p>
        <p className="truncate font-mono text-xs" title={value}>
          {value}
        </p>
      </div>
    </div>
  );
}
