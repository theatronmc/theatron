"use client";

import {
  type ColumnDef,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";

import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonTableRow } from "@/components/ui/skeleton";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { PAGE_SIZE, type ListSort } from "@/hooks/use-list-params";
import { cn } from "@/components/ui/utils";
import { DataTableHead } from "./data-table-head";
import { DataTableMobileList } from "./data-table-mobile-list";
import { DataTablePager } from "./data-table-pager";
import { alignsRight, staggerStyle } from "./data-table-style";
import { ListToolbar, type ActiveFilter } from "./list-toolbar";

import { Inbox, Search, type LucideIcon } from "lucide-react";
import React from "react";

export type DataTableDensity = "compact" | "default";

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  searchValue?: string;
  onSearchChange?: (searchValue: string) => void;
  currentPage: number;
  total: number;
  pageSize?: number;
  onPageChange: (newPage: number) => void;
  onPageSizeChange?: (size: number) => void;
  sort?: ListSort | null;
  onSortChange?: (sort: ListSort) => void;
  searchPlaceholder?: string;
  loadingLabel: string;
  emptyLabel: string;
  filters?: React.ReactNode;
  activeFilters?: ActiveFilter[];
  onClearFilters?: () => void;
  toolbar?: React.ReactNode;
  density?: DataTableDensity;
  emptyDescription?: string;
  emptyIcon?: LucideIcon;
  emptyAction?: React.ReactNode;
  isLoading?: boolean;
  staggerRows?: boolean;
  mobileCard?: (row: TData, index: number) => React.ReactNode;
  children?: React.ReactNode;
}

export function DataTable<TData, TValue>({
  columns,
  data,
  searchValue = "",
  onSearchChange,
  currentPage,
  total,
  pageSize = PAGE_SIZE,
  onPageChange,
  onPageSizeChange,
  sort = null,
  onSortChange,
  searchPlaceholder,
  loadingLabel,
  emptyLabel,
  filters,
  activeFilters = [],
  onClearFilters,
  toolbar,
  density = "default",
  emptyDescription,
  emptyIcon,
  emptyAction,
  isLoading = false,
  staggerRows = false,
  mobileCard,
  children,
}: Readonly<DataTableProps<TData, TValue>>) {
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = React.useState({});

  const { localSearchValue, isSearching, handleSearchChange } = useDebouncedSearch(searchValue, onSearchChange);

  const table = useReactTable({
    data,
    columns,
    enableColumnResizing: true,
    columnResizeMode: "onChange",
    getCoreRowModel: getCoreRowModel(),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    manualPagination: true,
    manualFiltering: true,
    manualSorting: true,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    state: {
      sorting: sort ? [{ id: sort.id, desc: sort.order === "desc" }] : [],
      columnVisibility,
      rowSelection,
      pagination: {
        pageIndex: currentPage - 1,
        pageSize,
      },
    },
  });

  const pending = isSearching || isLoading;

  const rows = table.getRowModel().rows;
  const showSkeleton = pending && rows.length === 0;
  const refreshing = pending && rows.length > 0;
  const dim = cn(
    "transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
    refreshing && "pointer-events-none opacity-50",
  );

  const pager = (
    <DataTablePager
      currentPage={currentPage}
      pageSize={pageSize}
      total={total}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      disabled={pending}
    />
  );

  const narrowed = localSearchValue.trim() !== "" || activeFilters.length > 0;
  const clearFilters =
    onClearFilters && activeFilters.length > 0 ? (
      <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
        Clear filters
      </Button>
    ) : undefined;
  const empty = (
    <EmptyState
      size="inline"
      icon={narrowed ? Search : (emptyIcon ?? Inbox)}
      title={emptyLabel}
      description={narrowed ? "Try a different search, or clear the filters." : emptyDescription}
      action={narrowed ? clearFilters : emptyAction}
    />
  );

  const avatarRows = density === "default";
  const skeletonColumns = Math.min(Math.max(columns.length - 1, 1), 4);

  let bodyRows: React.ReactNode;
  if (showSkeleton) {
    bodyRows = Array.from({ length: 5 }).map((_, i) => (
      <TableRow
        key={`skeleton-${i}`}
        className="border-0 hover:bg-transparent"
        aria-label={i === 0 ? loadingLabel : undefined}
        aria-busy={i === 0 ? true : undefined}
      >
        <TableCell colSpan={columns.length} className="p-0">
          <SkeletonTableRow avatar={avatarRows} columns={skeletonColumns} />
        </TableCell>
      </TableRow>
    ));
  } else if (rows.length) {
    bodyRows = rows.map((row, rowIndex) => (
      <TableRow
        key={row.id}
        style={staggerStyle(staggerRows, rowIndex)}
        data-state={row.getIsSelected() && "selected"}
        className={cn("hover:bg-surface-raised/40 border-0", density === "compact" ? "h-10" : "h-14")}
      >
        {row.getVisibleCells().map((cell) => {
          const right = alignsRight(cell.column.columnDef.meta);
          return (
            <TableCell
              key={cell.id}
              style={{ width: cell.column.getSize() }}
              className={cn("px-4 py-0", right && "text-right tabular-nums")}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>
          );
        })}
      </TableRow>
    ));
  } else {
    bodyRows = (
      <TableRow className="border-0 hover:bg-transparent">
        <TableCell colSpan={columns.length} className="p-0">
          {empty}
        </TableCell>
      </TableRow>
    );
  }

  return (
    <div data-density={density} className="w-full space-y-3">
      {(onSearchChange || filters || toolbar || activeFilters.length > 0) && (
        <ListToolbar
          search={
            onSearchChange
              ? { value: localSearchValue ?? "", onChange: handleSearchChange, placeholder: searchPlaceholder }
              : undefined
          }
          filters={filters}
          activeFilters={activeFilters}
          onClearFilters={onClearFilters}
          actions={toolbar}
        />
      )}

      {mobileCard && (
        <DataTableMobileList
          rows={rows}
          mobileCard={mobileCard}
          loadingLabel={loadingLabel}
          showSkeleton={showSkeleton}
          refreshing={refreshing}
          dim={dim}
          staggerRows={staggerRows}
          empty={empty}
          pager={pager}
        />
      )}

      <div className={cn("bg-surface overflow-hidden rounded-md", mobileCard && "hidden lg:block")}>
        <div className="overflow-x-auto">
          <Table className="text-body">
            <DataTableHead headerGroups={table.getHeaderGroups()} sort={sort} onSortChange={onSortChange} />
            <TableBody
              className={cn(dim, staggerRows && !showSkeleton && "stagger-children")}
              aria-busy={refreshing || undefined}
              inert={refreshing || undefined}
            >
              {bodyRows}
            </TableBody>
          </Table>
        </div>

        {pager}
      </div>

      {children}
    </div>
  );
}
