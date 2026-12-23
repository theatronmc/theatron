"use client";

import * as React from "react";
import { XIcon, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/components/ui/utils";
import { IconButton } from "./icon-button";
import { WorkspacePanel } from "./workspace-surface";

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
  className,
  bodyClassName,
  children,
  ...props
}: {
  as?: "section" | "aside";
  icon?: LucideIcon;
  iconClassName?: string;
  overline?: React.ReactNode;
  title?: React.ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  secondary?: React.ReactNode;
  destructive?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"section">, "title" | "className" | "children">) {
  const t = useTranslations("UiSheet");
  const heading = (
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
  );
  const footer =
    secondary || destructive ? (
      <footer
        data-slot="inspector-panel-footer"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-3"
      >
        {secondary ? <div className="flex min-w-0 flex-wrap items-center gap-2">{secondary}</div> : null}
        {destructive ? <div className="ml-auto flex shrink-0 items-center gap-2">{destructive}</div> : null}
      </footer>
    ) : null;
  return (
    <WorkspacePanel
      as={Component}
      data-slot="inspector-panel"
      heading={heading}
      footer={footer}
      className={className}
      bodyClassName={cn("flex flex-col gap-4 px-5 pb-5", bodyClassName)}
      {...props}
    >
      {children}
    </WorkspacePanel>
  );
}
