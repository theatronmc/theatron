import * as React from "react";

import { cn } from "@/components/ui/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "bg-surface-raised placeholder:text-muted-foreground focus-visible:ring-ring/50 aria-invalid:shadow-[inset_0_0_0_2px_var(--destructive)] aria-invalid:ring-destructive/50 flex field-sizing-content min-h-16 w-full rounded-md border-0 px-4 py-2 text-base transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
