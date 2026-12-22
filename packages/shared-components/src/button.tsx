"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";

import { cn } from "./utils";
import { TextMorph } from "./motion/text-morph";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none aria-invalid:border-destructive relative",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary),white_14%)]",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-[color-mix(in_oklch,var(--destructive),white_14%)]",
        outline: "border border-border-strong bg-transparent text-foreground hover:bg-foreground/8",
        secondary: "bg-surface-raised text-foreground hover:bg-overlay",
        // One step up the surface stack: the filled neutral button for a ground that is itself at
        // `surface-raised`, where `secondary` vanishes (a page header over the ambient wash). Its
        // rest is the top step, so its hover lightens the way the filled variants above do.
        raised: "bg-overlay text-foreground hover:bg-[color-mix(in_oklch,var(--overlay),white_14%)]",
        // A destructive action outside its own dialog, filled and quiet: the red at 15% under the
        // red label (`destructive-text`), as a soft badge wears it. The solid red stays the dialog's.
        "destructive-soft": "bg-destructive/15 text-destructive-text hover:bg-destructive/25",
        ghost: "text-foreground hover:bg-foreground/8",
        glass: "glass text-foreground hover:[background:color-mix(in_oklch,var(--glass-bg),white_10%)]",
        link: "text-primary underline-offset-4 hover:underline",
      },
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
