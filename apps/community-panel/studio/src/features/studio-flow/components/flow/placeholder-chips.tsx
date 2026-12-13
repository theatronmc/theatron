"use client";

import type { MouseEvent as ReactMouseEvent } from "react";

export interface PlaceholderChip {
  token: string;
  label?: string;
}

export function PlaceholderChips({
  title,
  placeholders,
  onInsert,
  onMouseDown,
}: {
  title: string;
  placeholders: readonly PlaceholderChip[];
  onInsert: (token: string) => void;
  onMouseDown?: (event: ReactMouseEvent) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </p>
      <div className="flex flex-wrap gap-2">
        {placeholders.map(({ token, label }) => (
          <button
            key={token}
            type="button"
            draggable
            className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border transition hover:text-foreground hover:ring-primary/40"
            onDragStart={(event) => {
              event.dataTransfer.setData("text/plain", token);
              event.dataTransfer.effectAllowed = "copy";
            }}
            onMouseDown={onMouseDown}
            onClick={() => onInsert(token)}
          >
            {label ? <span className="text-foreground">{label} </span> : null}
            {token}
          </button>
        ))}
      </div>
    </div>
  );
}
