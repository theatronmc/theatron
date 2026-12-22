"use client";

import { type HeaderGroup, flexRender } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/components/ui/utils";
import type { ListSort, SortOrder } from "@/hooks/use-list-params";
import { alignsRight } from "./data-table-style";

/** A click on a header: flip the column already sorted, or start a new one in its first direction. */
function nextSort(id: string, current: SortOrder | null, descFirst: boolean): ListSort {
  if (current) return { id, order: current === "asc" ? "desc" : "asc" };
  return { id, order: descFirst ? "desc" : "asc" };
}

export function DataTableHead<TData>({
  headerGroups,
  sort,
  onSortChange,
}: Readonly<{
  headerGroups: HeaderGroup<TData>[];
  sort: ListSort | null;
  onSortChange: ((sort: ListSort) => void) | undefined;
}>) {
  return (
    <TableHeader className="bg-surface-raised [&_tr]:border-0">
      {headerGroups.map((headerGroup) => (
        <TableRow key={headerGroup.id} className="border-0 hover:bg-transparent">
          {headerGroup.headers.map((header) => {
            const { columnDef } = header.column;
            const sortable = Boolean(onSortChange) && columnDef.enableSorting === true;
            const direction = sort?.id === header.column.id ? sort.order : null;
            const isActions = header.column.id === "actions";
            const right = alignsRight(columnDef.meta) || isActions;
            const rawLabel = header.isPlaceholder ? null : flexRender(columnDef.header, header.getContext());
            // The actions column has no visible title: its buttons name themselves.
            const label =
              isActions && typeof rawLabel === "string" ? <span className="sr-only">{rawLabel}</span> : rawLabel;
            return (
              <TableHead
                key={header.id}
                style={{ width: header.getSize() }}
                aria-sort={sortable ? ariaSort(direction) : undefined}
                className={cn("text-label text-muted-foreground h-10 px-4", right && "text-right")}
              >
                {sortable && label ? (
                  <button
                    type="button"
                    onClick={() =>
                      onSortChange?.(nextSort(header.column.id, direction, columnDef.sortDescFirst === true))
                    }
                    className={cn(
                      "hover:text-foreground focus-visible:text-foreground inline-flex cursor-pointer items-center gap-1.5 outline-none transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
                      direction && "text-foreground",
                    )}
                  >
                    {label}
                    <SortGlyph direction={direction} />
                  </button>
                ) : (
                  label
                )}
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );
}

function ariaSort(direction: SortOrder | null) {
  if (direction === "asc") return "ascending";
  if (direction === "desc") return "descending";
  return "none";
}

function SortGlyph({ direction }: Readonly<{ direction: SortOrder | null }>) {
  if (direction === "asc") return <ArrowUp className="size-3.5" aria-hidden />;
  if (direction === "desc") return <ArrowDown className="size-3.5" aria-hidden />;
  return <ArrowUpDown className="size-3.5 opacity-40" aria-hidden />;
}
