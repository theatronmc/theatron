"use client";

import type { ColumnDef } from "@tanstack/react-table";
import type { LucideIcon } from "lucide-react";
import { PageHeader } from "./page-header";
import { DataTable, type DataTableDensity } from "./data-table";
import type { ActiveFilter } from "./list-toolbar";
import { PAGE_SIZE, type ListSort } from "@/hooks/use-list-params";

/**
 * The frame every admin list screen wears: a `PageHeader` (title, description, the page's
 * PRIMARY action on the right) and a
 * `DataTable` under a `ListToolbar` (search left, filters, active-filter chips, `Clear filters`).
 *
 * WHAT STAYS WITH THE SCREEN. The data still comes from the screen's own query hook — the
 * listing endpoints differ (`?tenantId`, the server-links overlay, the `.items` vs `.data`
 * envelope) and that belongs where the screen knows about it. `useListParams` also stays up
 * there, because its `offset` and `limit` feed the query before this component ever renders,
 * and its `useSearchParams` is what forces the `Suspense` boundary at the page. This scaffold
 * owns only what was verbatim: the layout, the header and the table.
 *
 * Omit `onSearchChange` and the search box disappears — the same contract `DataTable` already
 * honours for a read-only listing. `onPageSizeChange`, `onSortChange`, `filters` and
 * `activeFilters` are opt-in the same way.
 */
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
  /* header */
  title: string;
  description?: string;
  /** The page's primary action (`Add …`), and any header-level secondary ones. */
  headerActions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
  /* table */
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  /** The <lg card for each row — see `DataTable.mobileCard`. Omit and the grid is used at every width. */
  mobileCard?: (row: TData, index: number) => React.ReactNode;
  /** Row height step; defaults to the identity-row 56, `compact` is 40. */
  density?: DataTableDensity;
  isLoading?: boolean;
  /** Rows rise in on arrival — see `DataTable.staggerRows`. */
  staggerRows?: boolean;
  loadingLabel: string;
  emptyLabel: string;
  emptyDescription?: string;
  emptyIcon?: LucideIcon;
  emptyAction?: React.ReactNode;
  /* search — drop `onSearchChange` to render no box */
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  /** Filter controls (Selects), after the search box. */
  filters?: React.ReactNode;
  activeFilters?: ActiveFilter[];
  onClearFilters?: () => void;
  /** Secondary list tools at the toolbar's right edge. */
  toolbar?: React.ReactNode;
  /* sort — server-side; drop `onSortChange` and no header is clickable */
  sort?: ListSort | null;
  onSortChange?: (sort: ListSort) => void;
  /* pagination — `total` drives the pager, the rest come from `useListParams` */
  total: number;
  currentPage: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /** Dialogs, rendered inside the table card where `<XDialogs/>` already lived. */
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
