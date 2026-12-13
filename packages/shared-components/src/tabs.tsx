"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { NumberSubtle, useSlidingIndicator } from "./motion"
import { cn } from "./utils"

/**
 * Segmented lists use a recessed pill track and an accent fill for the active tab.
 * Underline lists use a sliding accent bar for their selected tab.
 */
type TabsVariant = "segmented" | "underline"
type TabsSize = "default" | "sm"

const TabsStyleContext = React.createContext<{
  variant: TabsVariant
  size: TabsSize
}>({ variant: "segmented", size: "default" })

/** The track classes, exported so the options-driven `SegmentedControl` wears the same skin. */
export function segmentedTrackClass(size: TabsSize = "default") {
  return cn(
    "bg-surface-raised text-muted-foreground inline-flex w-fit items-center justify-center rounded-full",
    size === "sm" ? "h-control-xs gap-0.5 p-0.5" : "h-10 p-1",
  )
}

/** Shared pill geometry and selection treatment. */
export function segmentedItemClass(size: TabsSize = "default") {
  return cn(
    "relative inline-flex flex-1 items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap",
    "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
    "text-muted-foreground hover:text-foreground",
    "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    size === "sm" ? "text-caption min-h-6 px-2.5" : "h-[calc(100%-1px)] px-4 py-1 text-sm",
  )
}

function underlineTriggerClass() {
  return cn(
    "text-label relative -mb-px inline-flex h-control-md items-center justify-center gap-1.5 px-0.5 whitespace-nowrap",
    "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
    "text-muted-foreground hover:text-foreground data-[state=active]:text-foreground",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  )
}

/** The count chip beside a label; a number changes digit by digit. Shared with `SegmentedControl`. */
export function SegmentCount({ children }: { children: React.ReactNode }) {
  return (
    <span
      data-slot="segment-count"
      className="text-caption bg-foreground/10 min-w-5 rounded-full px-1.5 text-center tabular-nums"
    >
      {typeof children === "number" ? (
        <NumberSubtle value={children} format={String} />
      ) : (
        children
      )}
    </span>
  )
}

function useUnderlineIndicator() {
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const { indicatorRef, style } = useSlidingIndicator<HTMLSpanElement>(listRef)
  const indicator = (
    <span ref={indicatorRef} aria-hidden="true" data-slot="tabs-indicator" style={style} className="t-tabs-pill">
      <span className="bg-primary absolute inset-x-0 bottom-0 h-0.5 rounded-full" />
    </span>
  )
  return { listRef, indicator }
}

function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function TabsList({
  className,
  variant = "segmented",
  size = "default",
  ref,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & {
  variant?: TabsVariant
  size?: TabsSize
}) {
  const value = React.useMemo(() => ({ variant, size }), [variant, size])
  const { listRef, indicator } = useUnderlineIndicator()
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = variant === "underline" ? node : null
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
    },
    [listRef, ref, variant]
  )
  return (
    <TabsStyleContext.Provider value={value}>
      <TabsPrimitive.List
        ref={setRef}
        data-slot="tabs-list"
        data-variant={variant}
        className={cn(
          variant === "underline"
            ? "border-border text-muted-foreground relative flex w-full items-end gap-6 border-b"
            : segmentedTrackClass(size),
          className
        )}
        {...props}
      >
        {variant === "underline" && indicator}
        {children}
      </TabsPrimitive.List>
    </TabsStyleContext.Provider>
  )
}

function TabsTrigger({
  className,
  icon,
  count,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger> & {
  /** A leading glyph. */
  icon?: React.ReactNode
  /** A number (or short text) shown as a chip after the label. */
  count?: React.ReactNode
}) {
  const { variant, size } = React.useContext(TabsStyleContext)
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        variant === "underline" ? underlineTriggerClass() : segmentedItemClass(size),
        className
      )}
      {...props}
    >
      {icon}
      {children}
      {count != null && <SegmentCount>{count}</SegmentCount>}
    </TabsPrimitive.Trigger>
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
