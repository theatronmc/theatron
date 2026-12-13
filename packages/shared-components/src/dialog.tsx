"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useDragControls,
  type PanInfo,
} from "framer-motion";
import { AlertTriangleIcon, XIcon } from "lucide-react";

import { Button } from "./button";
import { cn } from "./utils";
import { useIsMobile } from "./use-mobile";

/**
 * ONE OVERLAY MODEL — shared by the Dialog (centred) and the Sheet (edge, `ui/sheet.tsx`):
 * scrim `--scrim`, panel on `--surface`, radius `lg` 28, inset-panel 24, a header (title-3 18/26/600
 * + description) whose close is a 36 icon button, a body, and a footer with the secondary action on
 * the left / right and the primary one bottom-right.
 */
export type DialogSize = "sm" | "md" | "lg";
export type DialogTone = "default" | "destructive";

/** Desktop max-widths. `md` equals the width the dialog always had (`sm:max-w-lg`). */
const DIALOG_SIZE: Record<DialogSize, string> = {
  sm: "sm:max-w-[25rem]",
  md: "sm:max-w-lg",
  lg: "sm:max-w-[40rem]",
};

/** `tone` reaches `DialogTitle` through context so a call site sets it once, on the content. */
const DialogToneContext = React.createContext<DialogTone>("default");

/**
 * The Root's open/onOpenChange, surfaced to `DialogContent`.
 *
 * On a phone `DialogContent` becomes a `framer-motion` bottom sheet, and framer needs the boolean
 * `open` to drive its enter/exit through `AnimatePresence`, plus `onOpenChange` so a drag-dismiss
 * can close the dialog. Radix keeps that state private to its own context, so we mirror it here.
 * Every call site in this app is controlled (`<Dialog open onOpenChange>`), so `open` is always a
 * real boolean; an uncontrolled dialog would fall back to `false` and simply not animate the sheet.
 */
const DialogOpenContext = React.createContext<{
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} | null>(null);

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return (
    <DialogOpenContext.Provider
      value={{ open: props.open, onOpenChange: props.onOpenChange }}
    >
      <DialogPrimitive.Root data-slot="dialog" {...props} />
    </DialogOpenContext.Provider>
  );
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-scrim",
        className,
      )}
      {...props}
    />
  );
}

/**
 * The close control, identical on both shapes: a ghost icon Button at the 36 step (`icon-sm`), with
 * the accessible name in a sr-only label. `className` places it (the desktop corner, the phone's
 * top edge beside the drag handle).
 */
function DialogCloseButton({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <DialogPrimitive.Close asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot="dialog-close"
        className={cn(
          "text-muted-foreground hover:text-foreground absolute",
          className,
        )}
      >
        <XIcon />
        <span className="sr-only">{label}</span>
      </Button>
    </DialogPrimitive.Close>
  );
}

/**
 * THE SHARED DIALOG — one component, two shapes by viewport.
 *
 * ## Desktop (≥768px)
 *
 * The centred panel: Radix mount/unmount with the tw-animate fade+zoom, `size` sm 400 / md 512 / lg 640
 * (md is the width it always had), radius lg 28, padding inset-panel 24, scrim `--scrim`. `tone`
 * "destructive" puts a warning icon and the destructive-text accent on the title.
 *
 * ## Mobile (<768px, `useIsMobile`) — a bottom sheet
 *
 * The same dialog becomes a `framer-motion` sheet that springs up from the bottom edge and slides
 * back down on close, capped at **75vh** with the body scrolling inside. It carries a drag HANDLE:
 * a phone has no ESC key, so dragging the handle down past a threshold (or flicking it) is the
 * primary dismiss, with the same close button as the desktop panel beside the handle (a drag is not
 * discoverable, and a pointer-only dismissal is not an option for keyboard users). This is transparent
 * — no call site changes; every `<Dialog>` in the app gains the sheet on a phone for free.
 *
 * ## Why the handle is the ONLY drag initiator
 *
 * `dragListener={false}` + `useDragControls`: the drag starts only from the handle's `onPointerDown`.
 * If the whole sheet were draggable, a swipe inside a scrollable body would fight the scroll and you
 * could never reach the bottom of a long list. The handle drags; the body scrolls.
 *
 * ## Mechanics
 *
 * `forceMount` + `AnimatePresence` is what lets the exit (slide-down) play before Radix unmounts;
 * `open` is read from `DialogOpenContext`. Radix still owns the focus trap, outside-click and aria.
 * `MotionConfig reducedMotion="user"` hands every animation here to the OS reduced-motion setting.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  closeLabel = "Close",
  size = "md",
  tone = "default",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  /** The X's accessible name, in the reader's language. */
  closeLabel?: string;
  /** Desktop width: sm 400 · md 512 (default) · lg 640. A phone always gets the full-width sheet. */
  size?: DialogSize;
  /** `destructive` puts a warning icon and the destructive-text accent on the title. */
  tone?: DialogTone;
}) {
  const isMobile = useIsMobile();
  const ctx = React.useContext(DialogOpenContext);
  const dragControls = useDragControls();

  // DESKTOP — the centred panel.
  if (!isMobile) {
    return (
      <DialogPortal data-slot="dialog-portal">
        <DialogOverlay />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-tone={tone}
          className={cn(
            "bg-surface data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg p-6 shadow-lg duration-200",
            DIALOG_SIZE[size],
            className,
          )}
          {...props}
        >
          <DialogToneContext.Provider value={tone}>
            {children}
          </DialogToneContext.Provider>
          {showCloseButton && (
            <DialogCloseButton label={closeLabel} className="top-5 right-5" />
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  }

  // MOBILE — a framer-motion bottom sheet.
  const open = ctx?.open ?? false;
  function onDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > 120 || info.velocity.y > 700)
      ctx?.onOpenChange?.(false);
  }

  return (
    <MotionConfig reducedMotion="user">
      {/* AnimatePresence's single child is the Portal; the nested overlay/sheet motion nodes run
          their enter/exit through presence context, which crosses the portal boundary. `forceMount`
          throughout hands mount/unmount to AnimatePresence instead of Radix, so the exit plays. */}
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal
            forceMount
            data-slot="dialog-portal"
            key="dialog-portal"
          >
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="bg-scrim fixed inset-0 z-50"
              />
            </DialogPrimitive.Overlay>

            <DialogPrimitive.Content
              asChild
              forceMount
              data-slot="dialog-content"
              data-tone={tone}
              // A bottom sheet autofocusing its first control would scroll it into view and yank
              // the sheet up — let the user reach for it.
              onOpenAutoFocus={(e) => e.preventDefault()}
              {...props}
            >
              <motion.div
                drag="y"
                dragControls={dragControls}
                dragListener={false}
                dragConstraints={{ top: 0 }}
                dragElastic={0.2}
                dragSnapToOrigin
                onDragEnd={onDragEnd}
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", stiffness: 400, damping: 38 }}
                className={cn(
                  "bg-surface fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col rounded-t-lg shadow-2xl outline-none",
                  className,
                )}
              >
                {/* The drag handle — the only drag initiator, so the body below stays scrollable. */}
                <div
                  onPointerDown={(e) => dragControls.start(e)}
                  className="flex shrink-0 cursor-grab touch-none items-center justify-center pt-3 pb-2 active:cursor-grabbing"
                  aria-hidden
                >
                  <span className="bg-border-strong h-1.5 w-10 rounded-full" />
                </div>

                {showCloseButton && (
                  <DialogCloseButton
                    label={closeLabel}
                    className="top-3 right-3"
                  />
                )}

                {/* The body mirrors the desktop panel's own `gap-4 p-6`, so a dialog that relied on
                    the panel for its spacing is not flush to the sheet edges on a phone. Full-bleed
                    modals (their content owns the padding) opt out by targeting this via their own
                    layout. */}
                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-6">
                  <DialogToneContext.Provider value={tone}>
                    {children}
                  </DialogToneContext.Provider>
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-left sm:pr-10", className)}
      {...props}
    />
  );
}

/** The content between header and footer. Text-sized for prose; put forms and lists straight in. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("text-body text-foreground flex flex-col gap-3", className)}
      {...props}
    />
  );
}

/** Secondary action(s) first, primary last: bottom-right on desktop, on top on a phone. */
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  const destructive = React.useContext(DialogToneContext) === "destructive";
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-title-3",
        destructive && "text-destructive-text flex items-center gap-2.5",
        className,
      )}
      {...props}
    >
      {destructive && (
        <AlertTriangleIcon className="size-5 shrink-0" aria-hidden />
      )}
      {children}
    </DialogPrimitive.Title>
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-body text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
