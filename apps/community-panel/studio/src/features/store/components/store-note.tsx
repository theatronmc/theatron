import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/components/ui/utils";

/**
 * Where a product's Buy or Install says how things stand: a column of the control and its short
 * notes, right-aligned beside the offer (centred under a page's state on the purchase page).
 */
export function StoreActionColumn({
  align = "end",
  className,
  ...props
}: ComponentProps<"div"> & { align?: "end" | "center" }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5",
        align === "end" ? "max-w-xs items-end text-right" : "items-center text-center",
        className,
      )}
      {...props}
    />
  );
}

/** One note in that column: quiet, or an alert a screen reader announces. */
export function StoreNote({
  alert = false,
  size = "caption",
  children,
}: Readonly<{
  alert?: boolean;
  size?: "caption" | "body";
  children: ReactNode;
}>) {
  return (
    <p
      role={alert ? "alert" : "status"}
      className={cn(
        alert ? "text-destructive-text" : "text-muted-foreground",
        size === "caption" ? "text-caption" : "text-body",
      )}
    >
      {children}
    </p>
  );
}
