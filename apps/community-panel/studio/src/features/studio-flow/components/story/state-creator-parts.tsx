"use client";

import type { ReactNode } from "react";
import { ChevronLeft, type LucideIcon } from "lucide-react";

const CARD_LAYOUTS = {
  grid: {
    button:
      "bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-28 items-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none",
    icon: "bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-xs",
  },
  list: {
    button:
      "bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-20 w-full items-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none",
    icon: "bg-primary/10 text-primary grid size-10 shrink-0 place-items-center rounded-xs",
  },
} as const;

export function StateTypeCard({
  icon: Icon,
  label,
  description,
  layout,
  ariaLabel,
  onSelect,
}: Readonly<{
  icon: LucideIcon;
  label: ReactNode;
  description: ReactNode;
  layout: keyof typeof CARD_LAYOUTS;
  ariaLabel?: string;
  onSelect: () => void;
}>) {
  return (
    <button type="button" aria-label={ariaLabel} className={CARD_LAYOUTS[layout].button} onClick={onSelect}>
      <span className={CARD_LAYOUTS[layout].icon}>
        <Icon className="size-4" />
      </span>
      <span>
        <strong className="block text-sm">{label}</strong>
        <span className="text-muted-foreground mt-1 block text-xs leading-5">{description}</span>
      </span>
    </button>
  );
}

export function ChangeTypeButton({ label, onClick }: Readonly<{ label: string; onClick: () => void }>) {
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
      onClick={onClick}
    >
      <ChevronLeft className="size-4" /> {label}
    </button>
  );
}
