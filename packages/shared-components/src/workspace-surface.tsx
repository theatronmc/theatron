import type { ComponentProps, ReactNode } from "react";
import { cn } from "./utils";

export type WorkspacePanelProps = Readonly<
  ComponentProps<"section"> & {
    as?: "aside" | "nav" | "section";
    heading?: ReactNode;
    footer?: ReactNode;
    bodyClassName?: string;
  }
>;

/** @public */
export function WorkspacePanel({
  as: Panel = "section",
  heading,
  footer,
  children,
  className,
  bodyClassName,
  ...props
}: WorkspacePanelProps) {
  return (
    <Panel className={cn("glass flex min-h-0 flex-col overflow-hidden rounded-lg", className)} {...props}>
      {heading ? <div className="shrink-0">{heading}</div> : null}
      <div
        data-slot="workspace-panel-body"
        className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", bodyClassName)}
      >
        {children}
      </div>
      {footer ? <div className="shrink-0">{footer}</div> : null}
    </Panel>
  );
}

const STACKED = {
  sm: "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)] max-sm:content-center max-sm:gap-1",
  md: "max-md:grid max-md:grid-cols-[minmax(0,1fr)] max-md:content-center max-md:gap-1 sm:max-md:gap-1",
  xl: "max-xl:grid max-xl:grid-cols-[minmax(0,1fr)] max-xl:content-center max-xl:gap-1 sm:max-xl:gap-1",
};

export type WorkspaceHeaderProps = Readonly<
  ComponentProps<"header"> & {
    leading?: ReactNode;
    actions?: ReactNode;
    stackBelow?: keyof typeof STACKED;
  }
>;

/** @public */
export function WorkspaceHeader({ leading, actions, stackBelow, children, className, ...props }: WorkspaceHeaderProps) {
  return (
    <header
      data-slot="workspace-header"
      className={cn(
        "pointer-events-none relative isolate flex min-h-[var(--workspace-header-height,4rem)] shrink-0 items-center gap-2 px-3 sm:gap-3 sm:px-4",
        stackBelow && STACKED[stackBelow],
        className,
      )}
      {...props}
    >
      <div
        data-slot="workspace-header-backdrop"
        aria-hidden
        className="absolute inset-x-0 top-0 -bottom-8 -z-10 bg-linear-to-b from-background to-transparent backdrop-blur-md [mask-image:linear-gradient(black_30%,transparent)]"
      />
      {leading ? (
        <div data-slot="workspace-header-leading" className="pointer-events-auto flex shrink-0 items-center">
          {leading}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <div data-slot="workspace-header-content" className="pointer-events-auto w-fit max-w-full">
          {children}
        </div>
      </div>
      {actions ? (
        <div data-slot="workspace-header-actions" className="pointer-events-auto flex shrink-0 items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
