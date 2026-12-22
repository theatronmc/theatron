"use client";

import type { ReactNode } from "react";

export function MobileCardMeta({ items }: Readonly<{ items: { label: string; value: ReactNode }[] }>) {
  const shown = items.filter((item) => item.value !== null && item.value !== undefined && item.value !== "");
  if (shown.length === 0) return null;

  return (
    <dl className="mt-3 flex flex-col gap-2">
      {shown.map((item) => (
        <div key={item.label} className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground shrink-0 pt-0.5 text-xs">{item.label}</dt>
          <dd className="flex min-w-0 items-center justify-end gap-2 text-right text-sm">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MobileCardActions({ children }: Readonly<{ children: ReactNode }>) {
  if (!children) return null;
  return <div className="mt-3 flex flex-wrap items-center justify-end gap-1">{children}</div>;
}
