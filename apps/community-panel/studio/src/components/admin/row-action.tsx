"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/components/ui/utils";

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
  label: string;
  tooltip?: string;
  onClick?: () => void;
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

export function RowActions({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="flex items-center justify-end gap-1">{children}</div>;
}
