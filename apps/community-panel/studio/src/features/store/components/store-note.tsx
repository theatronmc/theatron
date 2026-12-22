import type { ReactNode } from "react";
import { cn } from "@/components/ui/utils";

export function StoreNote({ alert = false, children }: Readonly<{ alert?: boolean; children: ReactNode }>) {
  return (
    <p
      role={alert ? "alert" : "status"}
      className={cn("text-body", alert ? "text-destructive-text" : "text-muted-foreground")}
    >
      {children}
    </p>
  );
}
