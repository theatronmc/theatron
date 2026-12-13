"use client";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Slot } from "@radix-ui/react-slot";
import { Avatar, AvatarFallback, AvatarImage } from "./avatar";
import { NotificationBadge } from "./motion";
import { cn } from "./utils";

export function SidebarRail({
  children,
  className,
  label = "Main navigation",
}: {
  children: ReactNode;
  className?: string;
  /** The landmark's accessible name, in the reader's language. */
  label?: string;
}) {
  return (
    <aside
      aria-label={label}
      className={cn(
        "glass fixed top-0 left-0 z-40 hidden h-[100dvh] w-[var(--rail-width)] flex-col items-center lg:flex",
        className,
      )}
    >
      {children}
    </aside>
  );
}
/** Scrollable item column with a 10px inset and 4px gaps. */
export function RailNav({ className, ...props }: ComponentProps<"nav">) {
  return (
    <nav
      className={cn(
        "flex flex-1 flex-col items-center gap-1 overflow-y-auto p-2.5",
        className,
      )}
      {...props}
    />
  );
}
export function FleetRailBody({
  brand,
  children,
}: {
  brand: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {brand}
      <RailNav>{children}</RailNav>
    </>
  );
}
export function RailBrand({
  asChild = false,
  className,
  ...props
}: ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      aria-label="Theatron"
      className={cn(
        "flex h-[116px] shrink-0 items-center justify-center",
        className,
      )}
      {...props}
    />
  );
}
/** Context back control, shared by web Studio and the local launcher. */
export function RailBack({
  asChild = false,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  const icon = <ArrowLeft className="size-7" aria-hidden />;
  return (
    <Comp
      className={cn(
        "text-muted-foreground hover:text-foreground flex h-[116px] w-full shrink-0 items-center justify-center transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        className,
      )}
      {...props}
    >
      {asChild ? slotContent(children, icon) : icon}
    </Comp>
  );
}

export function RailItem({
  icon: Icon,
  label,
  active,
  indicator = false,
  indicatorLabel = "Saved changes to publish",
  indicatorTone = "primary",
  tone,
  iconClassName,
  iconBadge,
  asChild = false,
  children,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  icon: LucideIcon;
  label: string;
  active: boolean;
  indicator?: boolean;
  /** What the indicator dot says to a screen reader, in the reader's language. */
  indicatorLabel?: string;
  /** `warning` for a problem the item points at; `primary` for saved work waiting. */
  indicatorTone?: "primary" | "warning";
  /** Colours the item while it is not the active one; the active item stays the primary colour. */
  tone?: "warning" | "destructive";
  iconClassName?: string;
  iconBadge?: ReactNode;
  asChild?: boolean;
  children?: ReactNode;
}) {
  const indicatorId = useId();
  const content = (
    <>
      <span className="relative">
        <Icon className={cn("size-7 shrink-0", iconClassName)} aria-hidden />
        {iconBadge}
        {/* Always mounted, so the dot can close as well as open (a `NotificationBadge`). */}
        <NotificationBadge show={indicator} className="-top-1 -right-1">
          {indicator ? (
            <span
              className={cn(
                "block size-2.5 rounded-full",
                indicatorTone === "warning" ? "bg-status-warning" : "bg-primary",
              )}
              aria-hidden
            />
          ) : null}
        </NotificationBadge>
        {/* A description, not part of the name: the item stays "Settings" for assistive tech and
            for tests, and the dot's meaning is read after it. Hidden ids still describe. */}
        {indicator && (
          <span id={indicatorId} hidden>
            {indicatorLabel}
          </span>
        )}
      </span>
      <span className="w-full text-center text-[13px] leading-tight font-medium tracking-tight">
        {label}
      </span>
    </>
  );
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      aria-current={active ? "page" : undefined}
      aria-describedby={indicator ? indicatorId : undefined}
      className={cn(
        "flex w-full flex-col items-center gap-1.5 rounded-md px-1 py-3.5",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        active
          ? "text-primary"
          : tone === "warning"
            ? "text-status-warning"
            : tone === "destructive"
              ? "text-destructive-text"
              : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    >
      {asChild ? slotContent(children, content) : content}
    </Comp>
  );
}
// A slot keeps the client's navigation semantics while sharing the complete visual content.
import { cloneElement, isValidElement, useId } from "react";
function slotContent(children: ReactNode, content: ReactNode) {
  if (!isValidElement<{ children?: ReactNode }>(children))
    throw new Error("An asChild rail control requires one element");
  return cloneElement(children, {}, content);
}
export function RailFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-2 px-2.5 py-3.5">
      {children}
    </div>
  );
}
export function RailAccount({
  avatarUrl,
  initial,
  badge,
  badgeTitle,
  active = false,
  asChild = false,
  children,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  avatarUrl?: string | null;
  initial: string;
  badge?: { label: string; color: string } | null;
  badgeTitle?: string;
  active?: boolean;
  asChild?: boolean;
  children?: ReactNode;
}) {
  const Comp = asChild ? Slot : "button";
  const content = (
    <>
      <Avatar className="bg-surface-raised size-13">
        {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
        <AvatarFallback className="bg-surface-raised text-muted-foreground text-base font-semibold uppercase">
          {initial}
        </AvatarFallback>
      </Avatar>
      {badge && (
        <span
          className="absolute -bottom-2 left-1/2 inline-flex -translate-x-1/2 items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-none whitespace-nowrap backdrop-blur-md"
          style={{
            color: badge.color,
            backgroundColor: `color-mix(in srgb, ${badge.color} 26%, transparent)`,
          }}
          title={badgeTitle ?? badge.label}
        >
          {badge.label.toUpperCase()}
        </span>
      )}
    </>
  );
  return (
    <Comp
      aria-label="Account settings"
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative rounded-full outline-none transition-[box-shadow,transform] duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] hover:scale-105",
        badge && "mb-2",
        // An open account menu (Radix sets data-state) lights the ring in the primary colour.
        badge
          ? "shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--rail-badge-ring)] data-[state=open]:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--primary)]"
          : "data-[state=open]:ring-primary data-[state=open]:ring-2 data-[state=open]:ring-offset-2 data-[state=open]:ring-offset-surface",
        active &&
          !badge &&
          "ring-primary ring-2 ring-offset-2 ring-offset-surface",
        className,
      )}
      style={
        badge
          ? ({ "--rail-badge-ring": badge.color } as CSSProperties)
          : undefined
      }
      {...props}
    >
      {asChild ? slotContent(children, content) : content}
    </Comp>
  );
}
export function RailIconButton({
  className,
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex size-13 items-center justify-center rounded-xs",
        "text-muted-foreground hover:text-foreground",
        "transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        className,
      )}
      {...props}
    />
  );
}
export function DashboardFrame({
  sidebar,
  bottomBar,
  children,
  mainClassName,
  ambientImageSrc,
}: {
  sidebar: ReactNode;
  bottomBar?: ReactNode;
  children: ReactNode;
  mainClassName?: string;
  ambientImageSrc: string;
}) {
  return (
    <div className="bg-background h-[100dvh] overflow-hidden">
      <div
        className="app-ambient"
        aria-hidden
        style={
          {
            "--app-ambient-image": `url(${JSON.stringify(ambientImageSrc)})`,
          } as CSSProperties
        }
      />
      {sidebar}
      <main
        className={cn(
          "relative z-10 flex h-full flex-col overflow-hidden lg:ml-[var(--rail-width)]",
          mainClassName,
        )}
      >
        {children}
      </main>
      {bottomBar}
    </div>
  );
}
