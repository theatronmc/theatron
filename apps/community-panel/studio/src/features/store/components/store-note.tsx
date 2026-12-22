import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/components/ui/utils";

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
