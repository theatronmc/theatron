"use client";

import { useId, useState, type ReactNode } from "react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";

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
  triggerClassName?: string;
  chevronClassName?: string;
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
