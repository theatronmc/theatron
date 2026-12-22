import type { ReactNode } from "react";
import { cn } from "@/components/ui/utils";

/** The one sentence of a product's status: quiet, or an alert a screen reader announces. */
export function StoreNote({ alert = false, children }: { alert?: boolean; children: ReactNode }) {
  return (
    <p role={alert ? "alert" : "status"} className={cn("text-body", alert ? "text-destructive-text" : "text-muted-foreground")}>
      {children}
    </p>
  );
}
