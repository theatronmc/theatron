import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/components/ui/utils";

const STAGE_LIGHT =
  "bg-[radial-gradient(ellipse_at_50%_90%,color-mix(in_oklch,var(--primary)_28%,transparent),transparent_70%)]";

export function StoreCardStage({
  children,
  corner,
  style,
  className,
}: Readonly<{
  children?: ReactNode;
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
