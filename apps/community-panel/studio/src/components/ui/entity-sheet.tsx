"use client";

import * as React from "react";
import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";

import { cn } from "@/components/ui/utils";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "./sheet";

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
  size?: "md" | "lg";
  modal?: boolean;
  title: React.ReactNode;
  tile?: React.ReactNode;
  badges?: React.ReactNode;
  description?: React.ReactNode;
  footerStart?: React.ReactNode;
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
