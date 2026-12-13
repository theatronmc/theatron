'use client'

import {
  type ColumnDef,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { SkeletonLine, SkeletonTableRow } from '@/components/ui/skeleton'
import { PAGE_SIZE, type ListSort, type SortOrder } from '@/hooks/use-list-params'
import { cn } from '@/components/ui/utils'
import { DataTablePager } from './data-table-pager'
import { ListToolbar, type ActiveFilter } from './list-toolbar'

import { ArrowDown, ArrowUp, ArrowUpDown, Inbox, Search, type LucideIcon } from 'lucide-react'
import React from 'react'

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /**
     * `right` for a number (a price, a count, a total): header and cells right-aligned, cells in
     * tabular figures, so magnitudes line up down the column. Text columns stay left.
     */
    align?: 'right'
  }
}

/**
 * ONE row-height scale, set per table with `density` and exposed as `data-density`:
 *   compact  40 — plain data rows (logs, balances, releases)
 *   default  56 — rows with an identity cell (avatar, two lines): staff, tenants, servers
 * The header is 40 in both.
 */
export type DataTableDensity = 'compact' | 'default'

/**
 * The admin list table, ported from `minecraft-edu-engine`'s `(admin)` route group. The
 * markup, class names and copy are theirs; what changed is that the predecessor had FOUR
 * byte-identical copies of this file (organizations, admins, servers, players) differing
 * only in a placeholder and two strings — those are props here.
 *
 * SERVER-SIDE PAGINATION, as there: `manualPagination` + `manualFiltering` with the engine's
 * `total`. The table never sees rows it is not rendering, so there is no client-side full fetch
 * to accidentally rely on.
 *
 * SERVER-SIDE SORTING too (`manualSorting`). Sorting the ten rows on screen would look right
 * and be wrong, so a header is clickable only when the screen passes `onSortChange` AND the
 * column opts in with `enableSorting: true` — its `id` is the sort key the engine receives.
 * `sortDescFirst` makes a column's first click descending (dates: newest first).
 *
 * `onSearchChange` is OPTIONAL: a screen whose engine listing takes no `search` parameter
 * omits it and gets no box, because a box that filtered the ten rows already on screen is
 * worse than none — it reports the unfiltered total beside itself.
 */
interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  searchValue?: string
  onSearchChange?: (searchValue: string) => void
  currentPage: number
  /** The engine's total for the current search and filters — drives the pager. */
  total: number
  pageSize?: number
  onPageChange: (newPage: number) => void
  /** Omit and the pager offers no page-size select. */
  onPageSizeChange?: (size: number) => void
  /** The current server-side sort, shown on its header. */
  sort?: ListSort | null
  /** Omit and no header is clickable. */
  onSortChange?: (sort: ListSort) => void
  searchPlaceholder?: string
  /** Shown while the query is in flight, e.g. `Loading servers…`. */
  loadingLabel: string
  /** Shown when the page is empty, e.g. `No servers found.`. */
  emptyLabel: string
  /** Filter controls (Selects), after the search box. */
  filters?: React.ReactNode
  /** The filters currently narrowing the list: shown as removable chips, with `Clear filters`. */
  activeFilters?: ActiveFilter[]
  onClearFilters?: () => void
  /** Secondary tools of the list, at the toolbar's right edge. The primary action is the page header's. */
  toolbar?: React.ReactNode
  /** Row height step. Defaults to `default` (56, an identity cell); `compact` is 40. */
  density?: DataTableDensity
  /** What an empty, unfiltered list says next: one sentence. */
  emptyDescription?: string
  /** The glyph for an empty, unfiltered list. A search glyph is shown only when searching or filtered. */
  emptyIcon?: LucideIcon
  /** The next step for an empty, unfiltered list, e.g. an `Add …` button. */
  emptyAction?: React.ReactNode
  /**
   * The query's own pending state; ORed with the search debounce. Skeleton rows show only while
   * there are no rows to show: when a search, a page or a refetch is pending over rows already on
   * screen, those rows stay, dimmed and `aria-busy`, instead of blinking out to a skeleton.
   */
  isLoading?: boolean
  /**
   * Rows (and mobile cards) rise in on arrival, one `--duration-stagger` apart (capped by
   * `stagger-children`). Opt-in so the admin tables stay as they were. Only rows new to the table
   * play it: a row that stays across a refetch keeps its key and does not replay.
   */
  staggerRows?: boolean
  /**
   * Mobile/tablet (<lg) opt-in: render this stacked card per row instead of the
   * horizontally-scrolling grid. Return the card BODY (identity + status + key meta + actions);
   * `DataTable` wraps it in a `bg-surface`, 28px-radius, border-less card — the platform card
   * style. Omit it and the grid is used at every width (no regression). Adapted from
   * `buypass-engine`'s `DataTable.mobileCard`, where every table carries a dedicated mobile card.
   */
  mobileCard?: (row: TData, index: number) => React.ReactNode
  /** Rendered last inside the card, where the predecessor rendered `<XDialogs />`. */
  children?: React.ReactNode
}

/** A click on a header: flip the column already sorted, or start a new one in its first direction. */
function nextSort(id: string, current: SortOrder | null, descFirst: boolean): ListSort {
  if (current) return { id, order: current === 'asc' ? 'desc' : 'asc' }
  return { id, order: descFirst ? 'desc' : 'asc' }
}

export function DataTable<TData, TValue>({
  columns,
  data,
  searchValue = '',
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
  density = 'default',
  emptyDescription,
  emptyIcon,
  emptyAction,
  isLoading = false,
  staggerRows = false,
  mobileCard,
  children,
}: DataTableProps<TData, TValue>) {
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({})
  const [rowSelection, setRowSelection] = React.useState({})

  const [localSearchValue, setLocalSearchValue] = React.useState(searchValue)
  const [isSearching, setIsSearching] = React.useState(false)

  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  React.useEffect(() => {
    setLocalSearchValue(searchValue)
    setIsSearching(false)
  }, [searchValue])

  const table = useReactTable({
    data,
    columns,
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    getCoreRowModel: getCoreRowModel(),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    manualPagination: true,
    manualFiltering: true,
    manualSorting: true,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    state: {
      sorting: sort ? [{ id: sort.id, desc: sort.order === 'desc' }] : [],
      columnVisibility,
      rowSelection,
      pagination: {
        pageIndex: currentPage - 1,
        pageSize,
      },
    },
  })

  const handleSearchChange = (value: string) => {
    setLocalSearchValue(value)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    if (value !== searchValue) {
      setIsSearching(true)

      debounceRef.current = setTimeout(() => {
        onSearchChange?.(value)
      }, 500)
    }
  }

  React.useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
      }
    }
  }, [])

  const pending = isSearching || isLoading

  const rows = table.getRowModel().rows
  // Skeleton only when there is nothing to keep; otherwise the rows on screen dim while it settles.
  const showSkeleton = pending && rows.length === 0
  const refreshing = pending && rows.length > 0
  const dim = cn(
    'transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]',
    refreshing && 'pointer-events-none opacity-50',
  )
  const rise = (index: number) =>
    staggerRows ? ({ '--stagger-index': index } as React.CSSProperties) : undefined

  // Extracted to a const so the desktop grid and the mobile card list render the SAME control.
  const pager = (
    <DataTablePager
      currentPage={currentPage}
      pageSize={pageSize}
      total={total}
      onPageChange={onPageChange}
      onPageSizeChange={onPageSizeChange}
      disabled={pending}
    />
  )

  /*
   * ONE empty state. A search glyph means "nothing matched": it appears only when the reader
   * searched or a filter is set, and then offers `Clear filters`. A list that is simply empty
   * says what belongs here and, when the screen provides one, the next step.
   */
  const narrowed = localSearchValue.trim() !== '' || activeFilters.length > 0
  const empty = (
    <EmptyState
      size="inline"
      icon={narrowed ? Search : (emptyIcon ?? Inbox)}
      title={emptyLabel}
      description={narrowed ? 'Try a different search, or clear the filters.' : emptyDescription}
      action={
        narrowed
          ? onClearFilters && activeFilters.length > 0
            ? (
                <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
                  Clear filters
                </Button>
              )
            : undefined
          : emptyAction
      }
    />
  )

  const avatarRows = density === 'default'
  const skeletonColumns = Math.min(Math.max(columns.length - 1, 1), 4)

  return (
    <div data-density={density} className="w-full space-y-3">
      {/* SEARCH LIVES OUTSIDE THE TABLE: a control that acts on the list, not a row of it. */}
      {(onSearchChange || filters || toolbar || activeFilters.length > 0) && (
        <ListToolbar
          search={
            onSearchChange
              ? { value: localSearchValue ?? '', onChange: handleSearchChange, placeholder: searchPlaceholder }
              : undefined
          }
          filters={filters}
          activeFilters={activeFilters}
          onClearFilters={onClearFilters}
          actions={toolbar}
        />
      )}

      {/* Mobile + tablet (<lg): standalone stacked cards, opt-in via `mobileCard`. Each row is a
          `bg-surface`, lg-radius (28), border-less card — the platform card style — so a wide grid
          is never read one horizontal-scroll column at a time on a phone. */}
      {mobileCard && (
        <div className="space-y-3 lg:hidden">
          {showSkeleton ? (
            <ul className="flex flex-col gap-2.5" aria-busy aria-label={loadingLabel}>
              {Array.from({ length: 5 }).map((_, i) => (
                <li key={`m-skeleton-${i}`} className="bg-surface rounded-lg p-4">
                  <SkeletonLine className="h-4 w-1/2" />
                  <SkeletonLine className="mt-3 h-3" />
                  <SkeletonLine className="mt-2 h-3 w-2/3" />
                </li>
              ))}
            </ul>
          ) : rows.length ? (
            <ul
              className={cn('flex flex-col gap-2.5', dim, staggerRows && 'stagger-children')}
              aria-busy={refreshing || undefined}
              inert={refreshing || undefined}
            >
              {rows.map((row, i) => (
                <li key={row.id} style={rise(i)} className="bg-surface rounded-lg p-4">
                  {mobileCard(row.original, i)}
                </li>
              ))}
            </ul>
          ) : (
            <div className="bg-surface rounded-lg p-6">{empty}</div>
          )}
          {pager}
        </div>
      )}

      {/*
       * SURFACE, NOT BORDER. The grid is a soft-cornered `surface` card (md, 16) with no outline;
       * the header separates from the body by a `surface-raised` step, and rows separate by hover,
       * not hairlines. Below `lg` it yields to the card list above.
       */}
      <div className={cn('bg-surface overflow-hidden rounded-md', mobileCard && 'hidden lg:block')}>
        <div className="overflow-x-auto">
          <Table className="text-body">
            <TableHeader className="bg-surface-raised [&_tr]:border-0">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id} className="border-0 hover:bg-transparent">
                  {headerGroup.headers.map((header) => {
                    const { columnDef } = header.column
                    const sortable = Boolean(onSortChange) && columnDef.enableSorting === true
                    const direction = sort?.id === header.column.id ? sort.order : null
                    const isActions = header.column.id === 'actions'
                    const right = columnDef.meta?.align === 'right' || isActions
                    const rawLabel = header.isPlaceholder
                      ? null
                      : flexRender(columnDef.header, header.getContext())
                    // The actions column has no visible title: its buttons name themselves.
                    const label = isActions && typeof rawLabel === 'string'
                      ? <span className="sr-only">{rawLabel}</span>
                      : rawLabel
                    return (
                      <TableHead
                        key={header.id}
                        style={{ width: header.getSize() }}
                        aria-sort={
                          sortable
                            ? direction === 'asc'
                              ? 'ascending'
                              : direction === 'desc'
                                ? 'descending'
                                : 'none'
                            : undefined
                        }
                        className={cn('text-label text-muted-foreground h-10 px-4', right && 'text-right')}
                      >
                        {sortable && label ? (
                          <button
                            type="button"
                            onClick={() =>
                              onSortChange?.(
                                nextSort(header.column.id, direction, columnDef.sortDescFirst === true),
                              )
                            }
                            className={cn(
                              'hover:text-foreground focus-visible:text-foreground inline-flex cursor-pointer items-center gap-1.5 outline-none transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]',
                              direction && 'text-foreground',
                            )}
                          >
                            {label}
                            {direction === 'asc' ? (
                              <ArrowUp className="size-3.5" aria-hidden />
                            ) : direction === 'desc' ? (
                              <ArrowDown className="size-3.5" aria-hidden />
                            ) : (
                              <ArrowUpDown className="size-3.5 opacity-40" aria-hidden />
                            )}
                          </button>
                        ) : (
                          label
                        )}
                      </TableHead>
                    )
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody
              className={cn(dim, staggerRows && !showSkeleton && 'stagger-children')}
              aria-busy={refreshing || undefined}
              inert={refreshing || undefined}
            >
              {showSkeleton ? (
                /*
                 * Skeleton ROWS at the table's own row height, not a spinner in a collapsed body:
                 * the box keeps the size it will be, so a search keystroke does not make the page
                 * jump and settle.
                 */
                Array.from({ length: 5 }).map((_, i) => (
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
                ))
              ) : rows.length ? (
                rows.map((row, rowIndex) => (
                  <TableRow
                    key={row.id}
                    style={rise(rowIndex)}
                    data-state={row.getIsSelected() && 'selected'}
                    className={cn(
                      'hover:bg-surface-raised/40 border-0',
                      density === 'compact' ? 'h-10' : 'h-14',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const right = cell.column.columnDef.meta?.align === 'right'
                      return (
                        <TableCell
                          key={cell.id}
                          style={{ width: cell.column.getSize() }}
                          className={cn('px-4 py-0', right && 'text-right tabular-nums')}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      )
                    })}
                  </TableRow>
                ))
              ) : (
                <TableRow className="border-0 hover:bg-transparent">
                  <TableCell colSpan={columns.length} className="p-0">
                    {empty}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>

        {pager}
      </div>

      {children}
    </div>
  )
}
