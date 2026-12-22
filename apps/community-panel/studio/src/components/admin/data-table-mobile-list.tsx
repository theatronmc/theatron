"use client";

import type { Row } from "@tanstack/react-table";
import type React from "react";

import { SkeletonLine } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/utils";
import { staggerStyle } from "./data-table-style";

/**
 * Mobile + tablet (<lg): standalone stacked cards, opt-in via `mobileCard`. Each row is a
 * `bg-surface`, lg-radius (28), border-less card — the platform card style — so a wide grid
 * is never read one horizontal-scroll column at a time on a phone.
 */
export function DataTableMobileList<TData>({
  rows,
  mobileCard,
  loadingLabel,
  showSkeleton,
  refreshing,
  dim,
  staggerRows,
  empty,
  pager,
}: Readonly<{
  rows: Row<TData>[];
  mobileCard: (row: TData, index: number) => React.ReactNode;
  loadingLabel: string;
  showSkeleton: boolean;
  refreshing: boolean;
  dim: string;
  staggerRows: boolean;
  empty: React.ReactNode;
  pager: React.ReactNode;
}>) {
  let body: React.ReactNode;
  if (showSkeleton) {
    body = (
      <ul className="flex flex-col gap-2.5" aria-busy aria-label={loadingLabel}>
        {Array.from({ length: 5 }).map((_, i) => (
          <li key={`m-skeleton-${i}`} className="bg-surface rounded-lg p-4">
            <SkeletonLine className="h-4 w-1/2" />
            <SkeletonLine className="mt-3 h-3" />
            <SkeletonLine className="mt-2 h-3 w-2/3" />
          </li>
        ))}
      </ul>
    );
  } else if (rows.length) {
    body = (
      <ul
        className={cn("flex flex-col gap-2.5", dim, staggerRows && "stagger-children")}
        aria-busy={refreshing || undefined}
        inert={refreshing || undefined}
      >
        {rows.map((row, i) => (
          <li key={row.id} style={staggerStyle(staggerRows, i)} className="bg-surface rounded-lg p-4">
            {mobileCard(row.original, i)}
          </li>
        ))}
      </ul>
    );
  } else {
    body = <div className="bg-surface rounded-lg p-6">{empty}</div>;
  }
  return (
    <div className="space-y-3 lg:hidden">
      {body}
      {pager}
    </div>
  );
}
