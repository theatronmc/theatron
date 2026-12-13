"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/utils";


export function InspectorSection({
  icon: Icon,
  title,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="glass rounded-[28px] p-4">
      <header className="mb-3 flex items-center gap-2.5">
        <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
          <Icon className="size-3.5" aria-hidden />
        </span>
        <h3 className="flex-1 truncate text-[11px] font-semibold tracking-[0.14em] uppercase">
          {title}
        </h3>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function InspectorField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-[10px]">{hint}</span> : null}
    </div>
  );
}

/**
 * A segmented control in the platform's `Tabs` idiom: a recessed pill track (`bg-surface-raised`,
 * fully rounded) with the active segment filled in the accent. Same shape as `ui/tabs`, no bevel.
 */
export function InspectorSegmented<T extends string>({
  value,
  options,
  onChange,
  columns,
}: {
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (v: T) => void;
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
