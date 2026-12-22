"use client";

import Link from "next/link";
import { useState } from "react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface RowMenuConfirm {
  title: string;
  description?: React.ReactNode;
  consequences?: React.ReactNode[];
  confirmLabel?: string;
  onConfirm: () => void | boolean | Promise<void | boolean>;
}

export interface RowMenuAction {
  id: string;
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  href?: string;
  disabled?: boolean;
  disabledReason?: string;
  destructive?: boolean;
  confirm?: RowMenuConfirm;
}

export function RowActionMenu({
  label,
  actions,
}: Readonly<{
  label: string;
  actions: ReadonlyArray<RowMenuAction | false | null | undefined>;
}>) {
  const [confirming, setConfirming] = useState<RowMenuAction | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const shown = actions.filter((action): action is RowMenuAction => Boolean(action));
  if (shown.length === 0) return null;

  const regular = shown.filter((action) => !action.destructive);
  const destructive = shown.filter((action) => action.destructive);

  const renderItem = (action: RowMenuAction) => {
    const Icon = action.icon;
    const body = (
      <>
        {Icon ? <Icon aria-hidden /> : null}
        <span className="flex min-w-0 flex-col">
          <span>{action.label}</span>
          {action.disabled && action.disabledReason ? (
            <span className="text-caption text-muted-foreground">{action.disabledReason}</span>
          ) : null}
        </span>
      </>
    );
    return (
      <DropdownMenuItem
        key={action.id}
        variant={action.destructive ? "destructive" : "default"}
        disabled={action.disabled}
        asChild={Boolean(action.href) && !action.disabled}
        onSelect={() => {
          if (action.confirm) {
            setConfirming(action);
            setConfirmOpen(true);
          } else action.onSelect?.();
        }}
      >
        {action.href && !action.disabled ? <Link href={action.href}>{body}</Link> : body}
      </DropdownMenuItem>
    );
  };

  return (
    <>
      {/* Radix: a modal menu handing focus to a modal dialog can leave pointer-events none on the body. */}
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={label}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>More actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-52">
          {regular.map(renderItem)}
          {regular.length > 0 && destructive.length > 0 ? <DropdownMenuSeparator /> : null}
          {destructive.map(renderItem)}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={confirming?.confirm?.title ?? ""}
        description={confirming?.confirm?.description}
        consequences={confirming?.confirm?.consequences}
        confirmLabel={confirming?.confirm?.confirmLabel}
        destructive={Boolean(confirming?.destructive)}
        onConfirm={() => confirming?.confirm?.onConfirm()}
      />
    </>
  );
}
