"use client"

import * as React from "react"
import * as SheetPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { IconButton } from "./icon-button"

import { cn } from "@/components/ui/utils"

/**
 * The edge variant of the one overlay model (the centred one is `ui/dialog.tsx`): scrim `--scrim`,
 * panel on `--surface`, radius lg 28 on the LEADING edge only, inset-panel 24, a header with a 36
 * icon-button close, a scrolling body and a footer slot (secondary left/right, primary bottom-right).
 *
 * `size` is the width of a side sheet: sm 400 (default) · md 480 · lg 560 · xl 720. Under 640px a
 * side sheet is 3/4 of the viewport, as before.
 */
export type SheetSize = "sm" | "md" | "lg" | "xl"

const SHEET_SIZE: Record<SheetSize, string> = {
  sm: "sm:max-w-[25rem]",
  md: "sm:max-w-[30rem]",
  lg: "sm:max-w-[35rem]",
  xl: "sm:max-w-[45rem]",
}

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-scrim",
        className
      )}
      {...props}
    />
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  size = "sm",
  closeLabel,
  showCloseButton = true,
  showOverlay = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  /** Width of a left/right sheet: sm 400 (default) · md 480 · lg 560 · xl 720. */
  size?: SheetSize;
  closeLabel?: string;
  showCloseButton?: boolean;
  /** `false` for a non-modal sheet (`<Sheet modal={false}>`): the page behind stays visible and live. */
  showOverlay?: boolean;
}) {
  const t = useTranslations("UiSheet")
  return (
    <SheetPortal>
      {showOverlay ? <SheetOverlay /> : null}
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "bg-surface data-[state=open]:animate-in data-[state=closed]:animate-out fixed z-50 flex flex-col gap-4 shadow-lg transition ease-[var(--ease-smooth-out)] data-[state=closed]:duration-[var(--duration-medium)] data-[state=open]:duration-[var(--duration-slow)]",
          side === "right" &&
            "data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-full w-3/4 rounded-l-lg",
          side === "right" && SHEET_SIZE[size],
          side === "left" &&
            "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left inset-y-0 left-0 h-full w-3/4 rounded-r-lg",
          side === "left" && SHEET_SIZE[size],
          // `h-auto` with no cap lets a tall top/bottom sheet grow past the viewport with nothing to
          // scroll — the overflow is then unreachable. Cap at `90dvh` (dynamic, so iOS Safari's
          // toolbar can't hide the top) and scroll inside; the bottom sheet also pads the home-
          // indicator area (a no-op until `viewport-fit=cover`, correct if it is ever set).
          side === "top" &&
            "data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top inset-x-0 top-0 max-h-[90dvh] overflow-y-auto rounded-b-lg",
          side === "bottom" &&
            "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-lg pb-[env(safe-area-inset-bottom)]",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close asChild>
            <IconButton
              size="sm"
              aria-label={closeLabel ?? t("close")}
              tooltip={false}
              data-slot="sheet-close"
              className="text-muted-foreground hover:text-foreground absolute top-5 right-5"
            >
              <XIcon />
            </IconButton>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-2 p-6 pr-16", className)}
      {...props}
    />
  )
}

/** The scrolling content between header and footer. */
function SheetBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-body"
      className={cn("text-body min-h-0 flex-1 overflow-y-auto px-6", className)}
      {...props}
    />
  )
}

/** Secondary action(s) first, primary last: bottom-right on desktop, on top on a phone. */
function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        "mt-auto flex flex-col-reverse gap-2 p-6 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-title-3 text-foreground", className)}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-body text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
