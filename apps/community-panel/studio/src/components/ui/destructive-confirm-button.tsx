"use client";

import * as React from "react";
import { Trash2, type LucideIcon } from "lucide-react";

import { cn } from "@/components/ui/utils";
import { Button } from "./button";
import { ConfirmDialog } from "./confirm-dialog";
import { destructiveGhost } from "./destructive-action";

/**
 * Opens a confirmation dialog from a destructive action. Defaults to a ghost button;
 * `destructive-soft` is the filled, quiet one (see `destructive-action.ts`).
 */
export function DestructiveConfirmButton({
  label,
  icon: Icon = Trash2,
  title,
  description,
  consequences,
  confirmLabel,
  onConfirm,
  disabled,
  className,
  testId,
  variant = "ghost",
}: {
  /** The button's own label: "Delete", "Delete node". */
  label: string;
  icon?: LucideIcon;
  /** The dialog's question: "Delete Mercante?". */
  title: string;
  description?: React.ReactNode;
  consequences?: React.ReactNode[];
  /** Defaults to `label`. */
  confirmLabel?: string;
  onConfirm: () => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  className?: string;
  testId?: string;
  variant?: "ghost" | "destructive-soft" | "destructive";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={variant === "destructive" ? "default" : "sm"}
        className={cn(variant === "ghost" && destructiveGhost, className)}
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-testid={testId}
      >
        {variant === "destructive" ? null : <Icon aria-hidden />}
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        consequences={consequences}
        confirmLabel={confirmLabel ?? label}
        onConfirm={onConfirm}
      />
    </>
  );
}
