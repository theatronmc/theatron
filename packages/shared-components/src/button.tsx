"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";

import { cn } from "./utils";
import { TextMorph } from "./motion/text-morph";

/**
 * ADR-0025: elevation is LIGHTNESS, not shadow.
 *
 * Every variant here used to carry a hard offset shadow — `shadow-[3px_4px_0_0_oklch(...)]`,
 * a light-theme sticker aesthetic — with the colour written inline. That was both the
 * largest single source of raw colours in the codebase and invisible-to-muddy on a near-black
 * page, where an opaque dark shadow reads as dirt rather than as depth. Variants now step the
 * surface stack instead, and the hover lift goes with the shadow that motivated it.
 *
 * Focus is not declared here. `globals.css` gives every `:focus-visible` element one ring, so
 * a per-component ring is a second answer to a question already settled.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none aria-invalid:border-destructive relative",
  {
    variants: {
      variant: {
        // Hover LIGHTENS on a dark ground (a dark hover reads as pressed/disabled): the fill mixes
        // toward white, and neutral variants step up to `overlay` / a foreground tint.
        default:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary),white_14%)]",
        // `--destructive` is the deep red fill and `--destructive-foreground` is white (5.38:1);
        // red TEXT elsewhere takes `--destructive-text`.
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-[color-mix(in_oklch,var(--destructive),white_14%)]",
        outline:
          "border border-border-strong bg-transparent text-foreground hover:bg-foreground/8",
        // The flat `surface-raised` pill the inputs and selects wear. It is also the old `soft`
        // (byte-identical, merged here): quiet in-form actions such as cancel.
        secondary: "bg-surface-raised text-foreground hover:bg-overlay",
        // One step up the surface stack: the filled neutral button for a ground that is itself at
        // `surface-raised`, where `secondary` vanishes (a page header over the ambient wash). Its
        // rest is the top step, so its hover lightens the way the filled variants above do.
        raised: "bg-overlay text-foreground hover:bg-[color-mix(in_oklch,var(--overlay),white_14%)]",
        // A destructive action outside its own dialog, filled and quiet: the red at 15% under the
        // red label (`destructive-text`), as a soft badge wears it. The solid red stays the dialog's.
        "destructive-soft": "bg-destructive/15 text-destructive-text hover:bg-destructive/25",
        ghost: "text-foreground hover:bg-foreground/8",
        // Keep full label contrast on translucent backgrounds.
        glass:
          "glass text-foreground hover:[background:color-mix(in_oklch,var(--glass-bg),white_10%)]",
        link: "text-primary underline-offset-4 hover:underline",
      },
      // Heights come from the control ladder in `styles.css` (--control-sm 36 · md 44 · lg 52) and
      // are shared with the form controls: `default` matches the Input and the default
      // SelectTrigger, `sm` the small SelectTrigger. Drop a button, a select and an input in one
      // row and they line up. The icon sizes track the same steps so an icon button is as tall as
      // its text sibling. `lg` is the auth / checkout / hero CTA.
      size: {
        default: "h-control-md px-4 py-2 has-[>svg]:px-3",
        sm: "h-control-sm gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-control-lg px-6 has-[>svg]:px-4",
        "icon-xs": "size-control-xs",
        icon: "size-control-md",
        "icon-sm": "size-control-sm",
        "icon-lg": "size-control-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /**
     * Work in flight. The button keeps its width (the label stays laid out but is hidden, a
     * spinner is centred over it), takes `aria-busy`, and is disabled so it cannot be pressed
     * twice. With `asChild` there is no button to put a spinner in: only `aria-busy` is set.
     *
     * A plain string or number label renders through `TextMorph`, so a label that changes
     * ("Save" to "Saving…") keeps its shared letters and morphs the rest. Anything else
     * (icons, several children, `asChild`) is rendered as given.
     */
    loading?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={loading || disabled}
      className={cn(
        buttonVariants({ variant, size, className }),
        // Hide the label without moving it: the text paints transparent (`currentColor` stays, so
        // the spinner keeps the variant's label colour) and icons drop out of view.
        loading &&
          !asChild &&
          "[-webkit-text-fill-color:transparent] [&_svg:not([data-slot=button-spinner])]:invisible disabled:opacity-100",
      )}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {typeof children === "string" || typeof children === "number" ? (
            <TextMorph text={String(children)} />
          ) : (
            children
          )}
          {loading && (
            <LoaderCircle
              data-slot="button-spinner"
              aria-hidden
              className="absolute inset-0 m-auto size-4 animate-spin"
            />
          )}
        </>
      )}
    </Comp>
  );
}

export { Button, buttonVariants };
