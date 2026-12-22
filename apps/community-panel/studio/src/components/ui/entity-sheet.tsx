"use client";

import * as React from "react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";

import { cn } from "@/components/ui/utils";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "./sheet";

/**
 * THE ONE WAY TO INSPECT AN ENTITY — a right sheet (480 / 560) for "who or what is this, and what can
 * I do with it": a player, an NPC, later a server or a member. It replaces the centred modals that
 * covered the thing being inspected.
 *
 * ANATOMY. Header: a 48 tile (avatar, head or icon), the name in title-3, and a row of badges (status
 * or type) beside the close button the sheet already owns. Body: `EntitySheetSection`s, scrolling.
 * Footer: sticky, `start` for the frequent actions and `end` for the one that must be set apart (a
 * destructive action is a ghost or outline there, never the primary).
 *
 * NON-MODAL BY CHOICE. `modal={false}` drops the scrim and the focus trap: on a map the point of
 * clicking a marker is to keep looking at it, so the page behind stays visible, live and clickable
 * (the caller keeps the marker highlighted). A click outside never closes it, since that click is
 * usually the next marker; Escape and the close button do.
 */
export function EntitySheet({
  open,
  onOpenChange,
  size = "md",
  modal = true,
  title,
  tile,
  badges,
  description,
  footerStart,
  footerEnd,
  children,
  className,
  ...props
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** md 480 or lg 560. */
  size?: "md" | "lg";
  /** `false` keeps the page behind visible and interactive (a map). */
  modal?: boolean;
  title: React.ReactNode;
  /** The 48 tile: an avatar, a head image or an icon. */
  tile?: React.ReactNode;
  /** Status or type badges, beside the name. */
  badges?: React.ReactNode;
  /** One line under the badges; the sheet's accessible description. */
  description?: React.ReactNode;
  /** Sticky footer, frequent non-destructive actions. */
  footerStart?: React.ReactNode;
  /** Sticky footer, set apart at the far edge: where a destructive action goes (ghost or outline). */
  footerEnd?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.ComponentProps<"div">, "title" | "children" | "className">) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={modal}>
      <SheetContent
        side="right"
        size={size}
        showOverlay={modal}
        data-slot="entity-sheet"
        {...(description ? {} : { "aria-describedby": undefined })}
        onInteractOutside={modal ? undefined : (event) => event.preventDefault()}
        className={cn("gap-0 max-sm:w-full", className)}
        {...props}
      >
        <SheetHeader className="shrink-0 flex-row items-center gap-4 pb-5">
          {tile ? (
            <div
              data-slot="entity-sheet-tile"
              className="bg-surface-raised flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm"
            >
              {tile}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <SheetTitle className="truncate">{title}</SheetTitle>
            {badges ? (
              <div data-slot="entity-sheet-badges" className="flex flex-wrap items-center gap-1.5">
                {badges}
              </div>
            ) : null}
            {description ? <SheetDescription className="text-caption">{description}</SheetDescription> : null}
          </div>
        </SheetHeader>
        <SheetBody>
          <div className="flex flex-col gap-6 pb-6">{children}</div>
        </SheetBody>
        {footerStart || footerEnd ? <EntitySheetFooter start={footerStart} end={footerEnd} /> : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Sticky footer: `start` holds the frequent, non-destructive actions; `end` is pushed to the far
 * edge, away from them. On a phone the two groups stack, `end` last.
 */
function EntitySheetFooter({ start, end }: Readonly<{ start?: React.ReactNode; end?: React.ReactNode }>) {
  return (
    <SheetFooter
      data-slot="entity-sheet-footer"
      className="bg-surface border-border shrink-0 flex-col items-stretch gap-3 border-t sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-2">{start}</div>
      {end ? <div className="flex flex-wrap items-center gap-2 sm:justify-end">{end}</div> : null}
    </SheetFooter>
  );
}

/**
 * A titled block of the body. `collapsible` turns the title into a disclosure button; the content
 * grows in through a lazy `Collapsible` and unmounts once closed, so a heavy or polled section (an
 * inventory) costs nothing until asked for.
 */
function EntitySheetSection({
  title,
  collapsible = false,
  defaultOpen = !collapsible,
  className,
  children,
}: Readonly<{
  title: React.ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}>) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return (
    <section data-slot="entity-sheet-section" className={cn("flex flex-col", !collapsible && "gap-3", className)}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((current) => !current)}
          className="text-label text-foreground -mx-2 flex h-control-xs items-center justify-between rounded-sm px-2 text-left hover:bg-foreground/8"
        >
          {title}
          <CollapsibleChevron open={open} className="text-muted-foreground" />
        </button>
      ) : (
        <h3 className="text-label text-foreground">{title}</h3>
      )}
      {collapsible ? (
        <Collapsible open={open} id={id} lazy innerClassName="pt-3">
          {children}
        </Collapsible>
      ) : (
        <div id={id}>{children}</div>
      )}
    </section>
  );
}

export { EntitySheetSection, EntitySheetFooter };
