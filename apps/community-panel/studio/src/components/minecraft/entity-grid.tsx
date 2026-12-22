"use client";

import { Skeleton } from "@/components/ui/skeleton";

export const entityGridClassName = "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3";

export function GridSkeleton() {
  return (
    <div className={entityGridClassName}>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[220px] w-full rounded-xs" />
      ))}
    </div>
  );
}
