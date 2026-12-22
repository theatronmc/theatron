"use client";

import * as React from "react";
import { XIcon, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/components/ui/utils";
import { IconButton } from "./icon-button";

/**
 * THE ONE "SELECT, THEN EDIT ON THE RIGHT" PANEL of Studio — the map's NPC / point / region
 * inspectors and the Flow node inspector share it, so the properties are always in the same place
 * and shaped the same way.
 *
 * Header: a 40 icon tile, the entity's type as the one overline, its name in title-3, and a close.
 * Body: scrolls; it holds `Field`s (sentence-case labels, never uppercase) in a 16 gap.
 * Footer: secondary actions sit on the left and the destructive trigger on the right by default.
 * Flow uses a full-width delete trigger that opens a ConfirmDialog.
 *
 * It is a surface, not a floating card: the caller places it (a docked column, an overlay on a phone).
 * The NPC page's floating panels and the quest drawers are NOT this primitive yet.
 */
export function InspectorPanel({
  as: Component = "section",
  icon: Icon,
  iconClassName,
  overline,
  title,
  onClose,
  closeLabel,
  secondary,
  destructive,
  destructiveFullWidth = false,
  className,
  bodyClassName,
  children,
  ...props
}: {
  /** `aside` for a docked landmark (give it an `aria-label`). */
  as?: "section" | "aside";
  icon?: LucideIcon;
  /** Colours the icon tile (a flow category colour); defaults to the quiet raised tile. */
  iconClassName?: string;
  /** The entity's type: "Character", "Region", "Condition". The panel's only overline. */
  overline?: React.ReactNode;
  title?: React.ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  /** Footer, left: cross-links, secondary actions. */
  secondary?: React.ReactNode;
  /** Footer action that opens the destructive confirmation. */
  destructive?: React.ReactNode;
  destructiveFullWidth?: boolean;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"section">, "title" | "className" | "children">) {
  const t = useTranslations("UiSheet");
  return (
    <Component data-slot="inspector-panel" className={cn("bg-surface flex min-h-0 flex-col", className)} {...props}>
      <header data-slot="inspector-panel-header" className="flex shrink-0 items-start gap-3 px-5 pt-5 pb-4">
        {Icon ? (
          <span
            data-slot="inspector-panel-tile"
            className={cn(
              "bg-surface-raised text-muted-foreground grid size-10 shrink-0 place-items-center rounded-sm",
              iconClassName,
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          {overline ? <p className="type-overline text-muted-foreground truncate">{overline}</p> : null}
          {title ? <div className="text-title-3 text-foreground mt-0.5 truncate">{title}</div> : null}
        </div>
        {onClose ? (
          <IconButton
            size="sm"
            aria-label={closeLabel ?? t("close")}
            onClick={onClose}
            className="text-muted-foreground -mt-1 -mr-2 shrink-0"
          >
            <XIcon />
          </IconButton>
        ) : null}
      </header>
      <div
        data-slot="inspector-panel-body"
        className={cn("flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5", bodyClassName)}
      >
        {children}
      </div>
      {secondary || destructive ? (
        <footer
          data-slot="inspector-panel-footer"
          className={cn(
            "bg-surface flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-3",
            !destructiveFullWidth && "border-border border-t",
          )}
        >
          {secondary ? <div className="flex min-w-0 flex-wrap items-center gap-2">{secondary}</div> : null}
          {destructive ? (
            <div className={cn("ml-auto flex shrink-0 items-center gap-2", destructiveFullWidth && "w-full")}>
              {destructive}
            </div>
          ) : null}
        </footer>
      ) : null}
    </Component>
  );
}
