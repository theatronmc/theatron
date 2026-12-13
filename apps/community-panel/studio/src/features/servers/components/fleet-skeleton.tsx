"use client";

import { Skeleton } from "@/components/ui/skeleton";

export function FleetSkeleton() {
  return (
    // SkeletonReveal pulses the whole block.
    <div className="flex flex-col gap-8 [&_[data-slot=skeleton]]:animate-none">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="bg-background/40 grid grid-cols-1 gap-4 rounded-[28px] p-4 sm:grid-cols-2 sm:p-5 lg:col-span-2 lg:min-h-[420px]">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="glass flex flex-col justify-between gap-4 rounded-2xl p-5"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-24 rounded-xs" />
                <Skeleton className="size-4 rounded-xs" />
              </div>
              <Skeleton className="h-12 w-20 rounded-xs" />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-4">
          {[0, 1].map((i) => (
            <Skeleton
              key={i}
              className="min-h-[220px] flex-1 rounded-[28px] lg:min-h-[150px]"
            />
          ))}
        </div>
      </div>

      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Skeleton className="h-7 w-36 rounded-xs" />
          <Skeleton className="mt-1 h-4 w-24 rounded-xs" />
        </div>
        <Skeleton className="hidden h-10 w-80 rounded-full sm:block" />
      </div>

      <div className="bg-background/40 rounded-[28px] p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <FleetCardSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}

function FleetCardSkeleton() {
  return (
    <div
      className="glass flex flex-col overflow-hidden rounded-[28px]"
      aria-hidden
    >
      <div className="relative h-24 w-full shrink-0">
        <Skeleton className="h-full w-full rounded-none" />
        <div className="from-surface absolute inset-0 bg-gradient-to-t to-transparent to-60%" />
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5 pt-3">
        <div>
          <Skeleton className="h-5 w-32 rounded-xs" />
          <Skeleton className="mt-1.5 h-6 w-20 rounded-full" />
        </div>
        <div className="border-border mt-auto grid grid-cols-3 gap-3 border-t pt-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1">
              <Skeleton className="h-2.5 w-14 rounded-xs" />
              <Skeleton className="h-4 w-10 rounded-xs" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
