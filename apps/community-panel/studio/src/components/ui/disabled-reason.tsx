"use client";

import { cloneElement, useId, type ReactElement, type ReactNode } from "react";

import { cn } from "@/components/ui/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

function DisabledReason({
  reason,
  mode = "tooltip",
  className,
  children,
}: Readonly<{
  reason?: ReactNode;
  mode?: "tooltip" | "text";
  className?: string;
  children: ReactElement<{ "aria-describedby"?: string }>;
}>) {
  const id = useId();
  if (!reason) return children;

  if (mode === "text") {
    return (
      <div className={cn("flex flex-col gap-2", className)}>
        {cloneElement(children, {
          "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
        })}
        <p id={id} className="text-muted-foreground text-center text-xs">
          {reason}
        </p>
      </div>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex cursor-not-allowed rounded-full", className)}>
          {cloneElement(children, {
            "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" "),
          })}
          <span id={id} hidden>
            {reason}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

export { DisabledReason };
