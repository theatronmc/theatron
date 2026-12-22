"use client";

import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export interface ActiveFilter {
  id: string;
  label: string;
  onRemove: () => void;
}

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
    label?: string;
  };
  filters?: React.ReactNode;
  activeFilters?: ActiveFilter[];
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
