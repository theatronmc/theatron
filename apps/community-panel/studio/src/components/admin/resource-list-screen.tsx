"use client";

import type { ColumnDef } from "@tanstack/react-table";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "./page-header";
import { DataTable, type DataTableDensity } from "./data-table";
import type { ActiveFilter } from "./list-toolbar";
import { PAGE_SIZE, type ListSort } from "@/hooks/use-list-params";

export function ResourceListScreen<TData, TValue>({
  title,
  description,
  headerActions,
  backHref,
  backLabel,
  columns,
  data,
  mobileCard,
  density,
  isLoading,
  staggerRows,
  loadingLabel,
  emptyLabel,
  emptyDescription,
  emptyIcon,
  emptyAction,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  filters,
  activeFilters,
  onClearFilters,
  toolbar,
  sort,
  onSortChange,
  total,
  currentPage,
  pageSize = PAGE_SIZE,
  onPageChange,
  onPageSizeChange,
  children,
}: Readonly<{
  title: string;
  description?: string;
  headerActions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  mobileCard?: (row: TData, index: number) => React.ReactNode;
  density?: DataTableDensity;
  isLoading?: boolean;
  staggerRows?: boolean;
  loadingLabel: string;
  emptyLabel: string;
  emptyDescription?: string;
  emptyIcon?: LucideIcon;
  emptyAction?: React.ReactNode;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  activeFilters?: ActiveFilter[];
  onClearFilters?: () => void;
  toolbar?: React.ReactNode;
  sort?: ListSort | null;
  onSortChange?: (sort: ListSort) => void;
  total: number;
  currentPage: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  children?: React.ReactNode;
}>) {
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        actions={headerActions}
        backHref={backHref}
        backLabel={backLabel}
      />

      <DataTable
        columns={columns}
        data={data}
        mobileCard={mobileCard}
        density={density}
        searchValue={searchValue}
        onSearchChange={onSearchChange}
        searchPlaceholder={searchPlaceholder}
        filters={filters}
        activeFilters={activeFilters}
        onClearFilters={onClearFilters}
        toolbar={toolbar}
        sort={sort}
        onSortChange={onSortChange}
        currentPage={currentPage}
        total={total}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        isLoading={isLoading}
        staggerRows={staggerRows}
        loadingLabel={loadingLabel}
        emptyLabel={emptyLabel}
        emptyDescription={emptyDescription}
        emptyIcon={emptyIcon}
        emptyAction={emptyAction}
      >
        {children}
      </DataTable>
    </div>
  );
}
