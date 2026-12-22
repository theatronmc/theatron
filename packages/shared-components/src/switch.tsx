"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "./utils";

export function Switch({
  checked,
  onCheckedChange,
  size = "sm",
  label,
  className,
  ...props
}: Omit<ComponentProps<"button">, "onChange" | "onClick" | "role" | "type"> & {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  /** `sm` 20×36 (default) · `lg` 28×48, for a setting row where the switch is the row's only control. */
  size?: "sm" | "lg";
  /** Visible text beside the track; becomes the accessible name. */
  label?: ReactNode;
}) {
  const large = size === "lg";
  const [shownChecked, setShownChecked] = useState(checked);
  const [travelled, setTravelled] = useState(false);
  if (checked !== shownChecked) {
    setShownChecked(checked);
    setTravelled(true);
  }
  const control = (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      data-on={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "t-toggle relative inline-flex shrink-0 cursor-pointer items-center rounded-full outline-none",
        "[--toggle-track:var(--duration-quick)]",
        large ? "[--toggle-travel:1.25rem]" : "[--toggle-travel:1rem]",
        travelled && "is-init",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "after:absolute after:inset-x-0 after:top-1/2 after:h-control-md after:-translate-y-1/2 after:content-['']",
        large ? "h-7 w-12" : "h-5 w-9",
        checked ? "bg-primary" : "bg-border-strong",
        !label && className,
      )}
    >
      <span
        className={cn("t-toggle-thumb bg-switch-thumb ml-0.5 inline-block rounded-full", large ? "size-6" : "size-4")}
      />
    </button>
  );
  if (!label) return control;
  return (
    <label
      data-slot="switch-label"
      className={cn(
        "inline-flex cursor-pointer items-center gap-3 text-sm font-medium select-none has-[:disabled]:text-muted-foreground has-[:disabled]:cursor-not-allowed",
        className,
      )}
    >
      {control}
      {label}
    </label>
  );
}
