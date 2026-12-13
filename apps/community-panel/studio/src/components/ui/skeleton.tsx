import { cn } from "@/components/ui/utils"

/**
 * The loading placeholder: a pulsing `--accent` (= surface-raised) shape the caller sizes with
 * classes, so it stays a drop-in for the 39 places that already draw their own. The pulse is a
 * CSS animation, so the global `prefers-reduced-motion` rule stops it; `motion-reduce:animate-none`
 * says so locally and survives a stylesheet that drops that rule.
 *
 * Radius follows the shape tokens: a text `line` is xs 4, a `block` (image, tile, avatar square)
 * is sm 8, a `card` is md 16 with its inner blocks one step down. Use the presets for the common
 * shapes and the bare `Skeleton` when a screen needs a bespoke one.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "bg-accent animate-pulse rounded-xs motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}

/** One line of text: 16 tall (a body line), full width unless sized. */
function SkeletonLine({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Skeleton
      data-variant="line"
      aria-hidden
      className={cn("h-4 w-full rounded-xs", className)}
      {...props}
    />
  )
}

/** A rectangle for an image, a chart or a tile: 8 radius, 96 tall unless sized. */
function SkeletonBlock({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Skeleton
      data-variant="block"
      aria-hidden
      className={cn("h-24 w-full rounded-sm", className)}
      {...props}
    />
  )
}

/** A card: surface panel (md 16, inset-card 20) with an icon tile, a title line and two body lines. */
function SkeletonCard({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton-card"
      aria-hidden
      className={cn(
        "bg-surface flex flex-col gap-4 rounded-md p-5",
        className
      )}
      {...props}
    >
      <div className="flex items-center gap-3">
        <Skeleton className="size-control-md shrink-0 rounded-sm" />
        <SkeletonLine className="h-5 w-1/2" />
      </div>
      <div className="flex flex-col gap-2">
        <SkeletonLine />
        <SkeletonLine className="w-4/5" />
      </div>
    </div>
  )
}

/**
 * A table row at the compact 40 step, or 56 with `avatar` (a round avatar and a two-line cell).
 * `columns` is how many cells follow the first; the first cell takes the remaining width.
 */
function SkeletonTableRow({
  avatar = false,
  columns = 3,
  className,
  ...props
}: React.ComponentProps<"div"> & { avatar?: boolean; columns?: number }) {
  return (
    <div
      data-slot="skeleton-table-row"
      aria-hidden
      className={cn(
        "flex items-center gap-4 px-4",
        avatar ? "h-14" : "h-10",
        className
      )}
      {...props}
    >
      {avatar ? <Skeleton className="size-9 shrink-0 rounded-full" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <SkeletonLine className={avatar ? "h-3.5 w-2/5" : "h-3.5 w-3/5"} />
        {avatar ? <SkeletonLine className="h-3 w-1/4" /> : null}
      </div>
      {Array.from({ length: columns }, (_, index) => (
        <SkeletonLine key={index} className="h-3.5 w-20 shrink-0 max-sm:hidden" />
      ))}
    </div>
  )
}

export {
  Skeleton,
  SkeletonLine,
  SkeletonBlock,
  SkeletonCard,
  SkeletonTableRow,
}
