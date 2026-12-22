"use client";

import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

/** One filter that is currently narrowing the list, shown as a removable chip. */
export interface ActiveFilter {
  id: string;
  /** "Status: Active" — the chip's text. */
  label: string;
  onRemove: () => void;
}

/**
 * The row above every admin list, laid out the same on every page:
 *
 *   [search 320]  [filter] [filter]  [chip ×] [chip ×]  Clear        … [actions]
 *
 * SEARCH is always on the left and always `w-80`. FILTERS are Selects in a fixed order, after
 * it. ACTIVE-FILTER CHIPS repeat what is narrowing the list (so an "empty" result never hides a
 * filter the reader forgot) and `Clear` drops them all; both appear only while a filter is set.
 * `actions` is for secondary tools of the list; the page's PRIMARY action ("Add user") belongs
 * in the `PageHeader`, so it is in the same place on every screen.
 *
 * Controls are the `sm` step (36), chips the `xs` step (28). Filters live in the URL wherever
 * the page already reads params (`useListParams`), so a filtered list is a link.
 */
export function ListToolbar({
  search,
  filters,
  activeFilters = [],
  onClearFilters,
  actions,
  className,
}: Readonly<{
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    /** The accessible name; defaults to the placeholder. */
    label?: string;
  };
  /** Select / menu controls, in the order they should appear. */
  filters?: React.ReactNode;
  activeFilters?: ActiveFilter[];
  /** Shown as `Clear` beside the chips. Omit and only the chips' own × remove filters. */
  onClearFilters?: () => void;
  actions?: React.ReactNode;
  className?: string;
}>) {
  const hasChips = activeFilters.length > 0;
  return (
    <div
      data-slot="list-toolbar"
      className={cn("flex flex-col items-stretch gap-3 md:flex-row md:flex-wrap md:items-center", className)}
    >
      {search ? (
        <Input
          size="sm"
          aria-label={search.label ?? search.placeholder ?? "Search"}
          placeholder={search.placeholder}
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
          leading={<Search aria-hidden />}
          wrapperClassName="w-full md:w-80"
        />
      ) : null}
      {filters ? <div className="flex flex-wrap items-center gap-2">{filters}</div> : null}
      {hasChips ? (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-2">
          {activeFilters.map((filter) => (
            <li key={filter.id}>
              <button
                type="button"
                onClick={filter.onRemove}
                aria-label={`Remove filter: ${filter.label}`}
                className="bg-surface-raised text-caption hover:text-foreground focus-visible:ring-ring/50 inline-flex h-control-xs items-center gap-1.5 rounded-full pr-2 pl-3 outline-none transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] focus-visible:ring-[3px]"
              >
                {filter.label}
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
          {onClearFilters ? (
            <li>
              <Button type="button" variant="ghost" size="sm" onClick={onClearFilters}>
                Clear filters
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {actions ? <div className="flex flex-wrap items-center gap-2 md:ml-auto">{actions}</div> : null}
    </div>
  );
}
