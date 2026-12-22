import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/components/ui/utils";

/** The primary light a product stands on; an item's tier recolours it through `style`. */
const STAGE_LIGHT =
  "bg-[radial-gradient(ellipse_at_50%_90%,color-mix(in_oklch,var(--primary)_28%,transparent),transparent_70%)]";

/**
 * The top of every product card, one height for every kind, so a row that mixes skins, items and
 * extensions lines up. `className` sets the height where it is not a card's.
 */
export function StoreCardStage({
  children,
  corner,
  style,
  className,
}: Readonly<{
  children?: ReactNode;
  /** A count pinned to the top-right corner (a bundle's size). */
  corner?: ReactNode;
  style?: CSSProperties;
  className?: string;
}>) {
  return (
    <div style={style} className={cn("relative flex h-64 items-center justify-center", STAGE_LIGHT, className)}>
      {children}
      {corner ? (
        <span className="bg-background/70 text-caption absolute top-3 right-3 rounded-full px-2.5 py-1 tabular-nums backdrop-blur">
          {corner}
        </span>
      ) : null}
    </div>
  );
}

/** The same light in small: a product in a bundle's contents list. */
export function StoreThumbStage({
  children,
  style,
  className,
}: Readonly<{
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}>) {
  return (
    <span
      style={style}
      className={cn(
        "bg-background/40 relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-sm",
        STAGE_LIGHT,
        className,
      )}
    >
      {children}
    </span>
  );
}
