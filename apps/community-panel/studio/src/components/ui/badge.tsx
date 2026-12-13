import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/components/ui/utils"

const badgeVariants = cva(
  "text-caption inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border px-2 py-0.5 whitespace-nowrap transition-colors [&>svg]:pointer-events-none [&>svg]:size-3 aria-invalid:border-destructive",
  {
    variants: {
      tone: {
        neutral:
          "[--badge-fill:var(--foreground)] [--badge-text:var(--foreground)] [--badge-solid-fg:var(--background)]",
        success:
          "[--badge-fill:var(--status-online)] [--badge-text:var(--status-online)] [--badge-solid-fg:var(--background)]",
        warning:
          "[--badge-fill:var(--status-warning)] [--badge-text:var(--status-warning)] [--badge-solid-fg:var(--background)]",
        danger:
          "[--badge-fill:var(--destructive)] [--badge-text:color-mix(in_oklch,var(--destructive-text),white_12%)] [--badge-solid-fg:var(--destructive-foreground)]",
        info:
          "[--badge-fill:var(--status-info)] [--badge-text:var(--status-info)] [--badge-solid-fg:var(--background)]",
      },
      appearance: {
        solid:
          "border-transparent bg-[var(--badge-fill)] text-[var(--badge-solid-fg)]",
        soft: "border-transparent bg-[color-mix(in_oklch,var(--badge-fill)_12%,transparent)] text-[var(--badge-text)]",
        outline:
          "border-[color-mix(in_oklch,var(--badge-fill)_45%,transparent)] bg-transparent text-[var(--badge-text)]",
      },
    },
    defaultVariants: {
      tone: "neutral",
      appearance: "soft",
    },
  }
)

type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>

function Badge({
  className,
  tone,
  appearance,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span"

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ tone, appearance }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants, type BadgeTone }
