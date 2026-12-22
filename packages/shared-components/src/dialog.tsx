"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, MotionConfig, motion, useDragControls, type PanInfo } from "framer-motion";
import { AlertTriangleIcon, XIcon } from "lucide-react";

import { Button } from "./button";
import { cn } from "./utils";
import { useIsMobile } from "./use-mobile";

export type DialogSize = "sm" | "md" | "lg";
export type DialogTone = "default" | "destructive";

const DIALOG_SIZE: Record<DialogSize, string> = {
  sm: "sm:max-w-[25rem]",
  md: "sm:max-w-lg",
  lg: "sm:max-w-[40rem]",
};

const DialogToneContext = React.createContext<DialogTone>("default");

const DialogOpenContext = React.createContext<{
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} | null>(null);

function Dialog({ ...props }: Readonly<React.ComponentProps<typeof DialogPrimitive.Root>>) {
  return (
    <DialogOpenContext.Provider value={{ open: props.open, onOpenChange: props.onOpenChange }}>
      <DialogPrimitive.Root data-slot="dialog" {...props} />
    </DialogOpenContext.Provider>
  );
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: Readonly<React.ComponentProps<typeof DialogPrimitive.Portal>>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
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

function DialogCloseButton({ label, className }: Readonly<{ label: string; className?: string }>) {
  return (
    <DialogPrimitive.Close asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot="dialog-close"
        className={cn("text-muted-foreground hover:text-foreground absolute", className)}
      >
        <XIcon />
        <span className="sr-only">{label}</span>
      </Button>
    </DialogPrimitive.Close>
  );
}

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
  closeLabel?: string;
  /** Desktop width: sm 400 · md 512 (default) · lg 640. A phone always gets the full-width sheet. */
  size?: DialogSize;
  /** `destructive` puts a warning icon and the destructive-text accent on the title. */
  tone?: DialogTone;
}) {
  const isMobile = useIsMobile();
  const ctx = React.useContext(DialogOpenContext);
  const dragControls = useDragControls();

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
          <DialogToneContext.Provider value={tone}>{children}</DialogToneContext.Provider>
          {showCloseButton && <DialogCloseButton label={closeLabel} className="top-5 right-5" />}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  }

  const open = ctx?.open ?? false;
  function onDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > 120 || info.velocity.y > 700) ctx?.onOpenChange?.(false);
  }

  return (
    <MotionConfig reducedMotion="user">
      {/* AnimatePresence's single child is the Portal; the nested overlay/sheet motion nodes run
          their enter/exit through presence context, which crosses the portal boundary. `forceMount`
          throughout hands mount/unmount to AnimatePresence instead of Radix, so the exit plays. */}
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount data-slot="dialog-portal" key="dialog-portal">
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
                <div
                  onPointerDown={(e) => dragControls.start(e)}
                  className="flex shrink-0 cursor-grab touch-none items-center justify-center pt-3 pb-2 active:cursor-grabbing"
                  aria-hidden
                >
                  <span className="bg-border-strong h-1.5 w-10 rounded-full" />
                </div>

                {showCloseButton && <DialogCloseButton label={closeLabel} className="top-3 right-3" />}

                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-6">
                  <DialogToneContext.Provider value={tone}>{children}</DialogToneContext.Provider>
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
    <div data-slot="dialog-header" className={cn("flex flex-col gap-2 text-left sm:pr-10", className)} {...props} />
  );
}

function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("text-body text-foreground flex flex-col gap-3", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, children, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  const destructive = React.useContext(DialogToneContext) === "destructive";
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-title-3", destructive && "text-destructive-text flex items-center gap-2.5", className)}
      {...props}
    >
      {destructive && <AlertTriangleIcon className="size-5 shrink-0" aria-hidden />}
      {children}
    </DialogPrimitive.Title>
  );
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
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
