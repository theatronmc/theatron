"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/components/ui/utils";

/**
 * ONE inline row action: an icon button with its tooltip, for the ways INTO a row (open it, view
 * it). Anything that CHANGES the row goes in the `RowActionMenu` behind it, with a text label.
 * A row keeps at most two of these, so a column of them reads as a link, not a toolbar.
 *
 * `label` is ALWAYS the `aria-label` (a tooltip is not an accessible name and never reaches a
 * keyboard user); `tooltip` overrides only the visible text. Give it an `href` and it renders as
 * a `Link`; give it `onClick` and it is a button. A disabled action keeps its slot so the
 * cluster is one width down the whole table, and says why in its label.
 */
export function RowAction({
  icon: Icon,
  label,
  tooltip,
  onClick,
  href,
  tone = "default",
  disabled = false,
  "data-testid": testId,
}: Readonly<{
  icon: LucideIcon;
  /** The accessible name — always set as `aria-label`, and the tooltip text unless `tooltip` is given. */
  label: string;
  /** Visible tooltip text, when it should read differently from the accessible name. */
  tooltip?: string;
  onClick?: () => void;
  /** Renders the action as a `Link` instead of a button. */
  href?: string;
  tone?: "default" | "destructive";
  disabled?: boolean;
  "data-testid"?: string;
}>) {
  const toneClass = cn(tone === "destructive" && "hover:text-destructive-text");

  if (href && !disabled) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon-sm" aria-label={label} data-testid={testId} className={toneClass}>
            <Link href={href}>
              <Icon />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{tooltip ?? label}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <IconButton
      size="sm"
      aria-label={label}
      tooltip={tooltip ?? label}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={toneClass}
    >
      <Icon />
    </IconButton>
  );
}

/** The cluster the `actions` column wraps its actions in — right-aligned, the table's last edge. */
export function RowActions({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="flex items-center justify-end gap-1">{children}</div>;
}
