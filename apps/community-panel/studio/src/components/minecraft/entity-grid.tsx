"use client";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * The responsive card grid the authoring catalogs share — one column on phones up to four on wide
 * screens. Exported as a className constant so each grid can drop its own cards into it, and as a
 * `GridSkeleton` for the loading state (four placeholder cards), which was an identical block in
 * every catalog screen.
 */
// Matches the fleet's "your servers" grid — up to three columns, not four, so the cards keep the
// same presence as the FleetCard they're modelled on.
export const entityGridClassName =
  "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3";

export function GridSkeleton() {
  return (
    <div className={entityGridClassName}>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[220px] w-full rounded-xs" />
      ))}
    </div>
  );
}
