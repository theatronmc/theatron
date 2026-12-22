"use client";

import { useId, useState, type ReactNode } from "react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";

/**
 * A toggle whose control is a filled pill with a chevron — the store plan cards' features toggle,
 * shared. A control, not a divider: sentence case, the chevron flipping when open. The content opens
 * and closes through `Collapsible` (the motion vocabulary's accordion); closed, it is `inert` and
 * hidden from assistive technology.
 */
export function DisclosurePill({
  label,
  children,
  className,
  triggerClassName,
  chevronClassName,
  defaultOpen = false,
}: Readonly<{
  label: ReactNode;
  children: ReactNode;
  className?: string;
  /** The pill's own look, over the default one: e.g. a notice's tone. */
  triggerClassName?: string;
  /** The chevron's colour, e.g. a plan accent. */
  chevronClassName?: string;
  /** Opens with the content already showing — for a page whose whole point is that content. */
  defaultOpen?: boolean;
}>) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "text-foreground/85 flex w-full cursor-pointer items-center justify-between gap-3 rounded-[28px] px-5 py-3 text-left text-sm font-medium transition-colors hover:bg-white/[0.09]",
          open ? "bg-white/[0.08]" : "bg-white/[0.05]",
          triggerClassName,
        )}
      >
        {label}
        <CollapsibleChevron open={open} className={cn("shrink-0", chevronClassName)} />
      </button>
      <Collapsible open={open} id={contentId}>
        {children}
      </Collapsible>
    </div>
  );
}
