"use client";

import type { ReactNode } from "react";

/**
 * The building blocks for a table's mobile card (see `DataTable.mobileCard`). `DataTable` owns the
 * card CHROME — the `bg-surface`, 28px-radius, border-less tile — and each table's `*.columns.tsx`
 * composes the BODY from these: an identity block (written per table), then a `MobileCardMeta`
 * label→value list, then a `MobileCardActions` row carrying the same `RowActions` the grid uses.
 *
 * Keeping the meta list and the action row here — rather than re-authoring the `dl`/flex markup in
 * four columns files — is what makes every table's card read as the same component instead of four
 * that drifted apart, which is the whole reason the grid was extracted in the first place.
 */

/**
 * A label→value list. A row whose value is `null`/`undefined`/`""` is dropped, so a card never
 * shows "Server —" for a field that simply has no data — the row just isn't there.
 */
export function MobileCardMeta({
  items,
}: {
  items: { label: string; value: ReactNode }[];
}) {
  const shown = items.filter(
    (item) => item.value !== null && item.value !== undefined && item.value !== "",
  );
  if (shown.length === 0) return null;

  return (
    <dl className="mt-3 flex flex-col gap-2">
      {shown.map((item) => (
        <div key={item.label} className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground shrink-0 pt-0.5 text-xs">{item.label}</dt>
          <dd className="flex min-w-0 items-center justify-end gap-2 text-right text-sm">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The card's trailing action row — the SAME `RowActions` the grid renders, given its own line so
 * a table with several actions (the fleet's five) has room for 44px touch targets instead of
 * crushing them beside the identity. Pass `null`/`false` to omit the row entirely; a caller that
 * only knows at render time whether a row is actionable (a member the caller can't administer)
 * should gate on that and pass nothing, rather than passing a `RowActions` that renders empty.
 */
export function MobileCardActions({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-end gap-1">{children}</div>
  );
}
