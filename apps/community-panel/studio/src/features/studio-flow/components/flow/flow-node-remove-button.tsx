"use client";

import { Trash2 } from "lucide-react";
import { cn } from "@/components/ui/utils";

export function FlowNodeRemoveButton({
  label,
  selected,
  disabled = false,
  onRemove,
}: Readonly<{
  label: string;
  selected: boolean;
  disabled?: boolean;
  onRemove: () => void;
}>) {
  return (
    <button
      type="button"
      className={cn(
        "nodrag nopan bg-destructive text-destructive-foreground absolute -top-2 -right-2 z-20 grid size-8 place-items-center rounded-full shadow-md transition-opacity focus:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-40",
        selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
      )}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onRemove();
      }}
    >
      <Trash2 className="size-4" aria-hidden />
    </button>
  );
}
