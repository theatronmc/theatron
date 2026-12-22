"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "./utils";

/**
 * A switch. Hand-rolled rather than `@radix-ui/react-switch`, because the only thing Radix adds
 * over `role="switch"` + `aria-checked` here is a form-field hidden input, and none of the places
 * this is used submits a form — they write straight into a store or an IPC call.
 *
 * Shared by the web and the launcher (the web's `components/ui/switch` re-exports it). The thumb
 * is `--switch-thumb` on both states so it reads as a physical cap over the track, and the
 * off-track is `--border-strong` rather than the quiet border: an unchecked switch is still a
 * control, and it owes the 3:1 non-text floor even when nobody has touched it.
 *
 * `label` renders the words beside the track and IS the accessible name; the whole label is the
 * click target. Without `label` the caller owns the name (`aria-label`), as before. Either way a
 * pseudo-element stretches the hit area to the 44px control step, since the track is only 20/28 tall.
 *
 * The thumb travels with the double-bounce of `toggle.css` (overshoot, then settle). `is-init`
 * arrives when `checked` actually changes, never at mount and never on the click itself: a
 * controlled switch whose value is written back later (a server round-trip) would otherwise play
 * the travel against the old value, and a change that arrives without a click still slides. The
 * thumb's resting inset is a margin because the keyframes own `translate`.
 */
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
  // Compared during render (not in an effect), so the class lands in the same commit as `data-on`.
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
        // The track's colour fade stays the house one; `.t-toggle` zeroes it by default.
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
