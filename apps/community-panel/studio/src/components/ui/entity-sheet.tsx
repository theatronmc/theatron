"use client";

import * as React from "react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";

import { cn } from "@/components/ui/utils";

export function EntitySheetSection({
  title,
  collapsible = false,
  defaultOpen = !collapsible,
  className,
  children,
}: Readonly<{
  title: React.ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}>) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return (
    <section data-slot="entity-sheet-section" className={cn("flex flex-col", !collapsible && "gap-3", className)}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((current) => !current)}
          className="text-label text-foreground -mx-2 flex h-control-xs items-center justify-between rounded-sm px-2 text-left hover:bg-foreground/8"
        >
          {title}
          <CollapsibleChevron open={open} className="text-muted-foreground" />
        </button>
      ) : (
        <h3 className="text-label text-foreground">{title}</h3>
      )}
      {collapsible ? (
        <Collapsible open={open} id={id} lazy innerClassName="pt-3">
          {children}
        </Collapsible>
      ) : (
        <div id={id}>{children}</div>
      )}
    </section>
  );
}
