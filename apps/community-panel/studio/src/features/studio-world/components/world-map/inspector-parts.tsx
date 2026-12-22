"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function InspectorSection({
  icon: Icon,
  title,
  actions,
  children,
}: Readonly<{
  icon: LucideIcon;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <section className="glass rounded-[28px] p-4">
      <header className="mb-3 flex items-center gap-2.5">
        <span className="bg-primary/15 text-primary flex size-7 shrink-0 items-center justify-center rounded-full">
          <Icon className="size-3.5" aria-hidden />
        </span>
        <h3 className="flex-1 truncate text-[11px] font-semibold tracking-[0.14em] uppercase">{title}</h3>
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
}: Readonly<{ label: string; hint?: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-muted-foreground text-[10px] tracking-[0.14em] uppercase">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-[10px]">{hint}</span> : null}
    </div>
  );
}
