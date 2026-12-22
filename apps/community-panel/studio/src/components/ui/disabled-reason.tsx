"use client";

import { cloneElement, useId, type ReactElement, type ReactNode } from "react";

import { cn } from "@/components/ui/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/**
 * Says WHY a control is disabled. A dimmed primary button with no explanation is a dead end: the
 * user cannot tell a rule they have not met from a bug.
 *
 * - `tooltip` (default): hover. A disabled `<button>` receives no pointer events, so a plain
 *   wrapper around it is the hoverable thing and the tooltip hangs off it. Assistive technology
 *   reads the reason as the button's description. Pointer-only disclosure fails on touch, so use
 *   `text` for anything a phone user must read.
 * - `text`: the reason is printed under the control and linked with `aria-describedby`.
 *
 * With no `reason` it renders its child untouched, so call sites pass the reason conditionally:
 *   `<DisabledReason reason={valid ? undefined : t("fixThis")}><Button disabled={!valid}/></DisabledReason>`
 */
function DisabledReason({
  reason,
  mode = "tooltip",
  className,
  children,
}: Readonly<{
  reason?: ReactNode;
  mode?: "tooltip" | "text";
  /** Layout classes for the wrapper (e.g. `w-full` around a full-width button). */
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
