"use client";

import type { ComponentProps, ReactNode } from "react";
import { InspectorPanel } from "@/components/ui/inspector-panel";

export function MapInspectorPanel({
  overline,
  ...props
}: Readonly<
  Pick<ComponentProps<typeof InspectorPanel>, "icon" | "title" | "onClose" | "children"> & { overline: string }
>) {
  return (
    <InspectorPanel
      {...props}
      as="aside"
      aria-label={overline}
      className="h-full"
      iconClassName="bg-primary/15 text-primary rounded-xs"
      overline={overline}
    />
  );
}

export function dismissesInspector(
  event: Readonly<{ key: string; defaultPrevented: boolean; target: EventTarget; currentTarget: Node }>,
): boolean {
  return event.key === "Escape" && !event.defaultPrevented && event.currentTarget.contains(event.target as Node);
}

export function InspectorField({
  label,
  hint,
  children,
}: Readonly<{ label: string; hint?: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-foreground text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-caption">{hint}</span> : null}
    </div>
  );
}
