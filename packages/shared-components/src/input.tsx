import * as React from "react";

import { cn } from "./utils";

/**
 * A FILLED PILL, NO BORDER: the `surface-raised` fill is the field (owner decision 2026-12-08,
 * back to the borderless look). Fully round, `control-md` tall (`size="sm"` = `control-sm`).
 * No elevation shadow — ADR-0025, depth is lightness.
 *
 * `leading` and `trailing` are the icon slots (a mail glyph, a reveal-password button). They sit
 * inside the pill; the field pads itself to clear them. `leading` ignores the pointer (it is a
 * glyph); `trailing` takes it, so a button there is clickable. Without either slot the output is
 * the bare `<input>`, so a `Field` or a `ref` sees the same element as before.
 */
type InputProps = Omit<React.ComponentProps<"input">, "size"> & {
  size?: "default" | "sm";
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Classes for the slot wrapper, used only when a slot is present. */
  wrapperClassName?: string;
};

function Input({
  className,
  type,
  size = "default",
  leading,
  trailing,
  wrapperClassName,
  ...props
}: InputProps) {
  const input = (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground bg-surface-raised w-full min-w-0 rounded-full border-0 px-4 py-1 text-base transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        size === "sm" ? "h-control-sm" : "h-control-md",
        "focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        // Invalid = a 2px inset red line (inset, so the box never shifts) and a red focus ring. The ring width only exists under `focus-visible`, so the
        // edge is what shows when the field is NOT focused.
        "aria-invalid:shadow-[inset_0_0_0_2px_var(--destructive)] aria-invalid:ring-destructive/50",
        leading && "pl-10",
        trailing && "pr-10",
        className,
      )}
      {...props}
    />
  );
  if (!leading && !trailing) return input;
  return (
    <div data-slot="input-wrapper" className={cn("relative w-full", wrapperClassName)}>
      {leading ? (
        <span className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 flex -translate-y-1/2 items-center [&_svg:not([class*='size-'])]:size-4">
          {leading}
        </span>
      ) : null}
      {input}
      {trailing ? (
        <span className="text-muted-foreground absolute top-1/2 right-3 flex -translate-y-1/2 items-center [&_svg:not([class*='size-'])]:size-4">
          {trailing}
        </span>
      ) : null}
    </div>
  );
}

export { Input, type InputProps };
