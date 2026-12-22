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

/** What a destructive item asks before it runs: always a `ConfirmDialog`, never a bare click. */
export interface RowMenuConfirm {
  title: string;
  description?: React.ReactNode;
  /** What will be lost, one line each. */
  consequences?: React.ReactNode[];
  confirmLabel?: string;
  onConfirm: () => void | boolean | Promise<void | boolean>;
}

export interface RowMenuAction {
  id: string;
  /** A verb phrase that depends on state: "Deactivate" / "Reactivate". */
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  /** Renders the item as a link. */
  href?: string;
  disabled?: boolean;
  /** Printed under the label of a disabled item: why it cannot run. */
  disabledReason?: string;
  /**
   * Red, and moved after a separator at the bottom, whatever order it is declared in. It must
   * either carry `confirm` (this menu asks) or open the screen's own confirmation in `onSelect`.
   * A non-destructive item may carry `confirm` too (a privilege change): the dialog is then the
   * neutral one, not the red one.
   */
  destructive?: boolean;
  confirm?: RowMenuConfirm;
}

/**
 * A row's overflow menu: every action that CHANGES the row, as a labelled item, so no verb hides
 * behind a bare icon. Non-destructive items come first in the order given; destructive ones are
 * red, last, after a separator, and always go through a `ConfirmDialog`.
 *
 * The trigger is the same ghost icon button as a `RowAction`, so the cluster reads as one
 * control. `label` is its accessible name ("More actions for Scuola Pascoli"); the tooltip only
 * says what it is. An empty `actions` list renders nothing.
 *
 * `modal={false}`: its items open dialogs, and a modal menu handing focus to a modal dialog as
 * it closes can leave `pointer-events: none` on the body, a page that stops answering clicks. The
 * `confirm` dialog is rendered OUTSIDE the menu for the same reason: an item's own subtree
 * unmounts when the menu closes.
 */
export function RowActionMenu({
  label,
  actions,
}: Readonly<{
  label: string;
  actions: ReadonlyArray<RowMenuAction | false | null | undefined>;
}>) {
  // The dialog's content outlives its `open`, so the title does not blank out while it fades.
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
