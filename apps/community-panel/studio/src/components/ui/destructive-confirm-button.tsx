"use client";

import * as React from "react";
import { Trash2, type LucideIcon } from "lucide-react";

import { cn } from "@/components/ui/utils";
import { Button } from "./button";
import { ConfirmDialog } from "./confirm-dialog";
import { destructiveGhost } from "./destructive-action";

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
}: Readonly<{
  label: string;
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  consequences?: React.ReactNode[];
  confirmLabel?: string;
  onConfirm: () => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  className?: string;
  testId?: string;
  variant?: "ghost" | "destructive";
}>) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={variant === "ghost" ? "sm" : "default"}
        className={cn(variant === "ghost" && destructiveGhost, className)}
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-testid={testId}
      >
        {variant === "ghost" ? <Icon aria-hidden /> : null}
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
