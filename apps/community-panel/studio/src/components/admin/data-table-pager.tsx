"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PAGE_SIZE_OPTIONS } from "@/hooks/use-list-params";
import { cn } from "@/components/ui/utils";
import { pageWindow } from "./page-window";

export function DataTablePager({
  currentPage,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
  className,
}: Readonly<{
  currentPage: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  disabled?: boolean;
  className?: string;
}>) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1 && (!onPageSizeChange || total <= PAGE_SIZE_OPTIONS[0])) return null;

  const page = Math.min(currentPage, totalPages);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const goTo = (target: number) => {
    if (target !== currentPage) onPageChange(target);
  };

  return (
    <nav
      aria-label="Pagination"
      className={cn("flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between", className)}
    >
      <div className="flex items-center gap-3">
        <span className="text-muted-foreground font-mono text-sm tabular-nums">
          {from}–{to} of {total}
        </span>
        {onPageSizeChange ? (
          <Select
            value={String(pageSize)}
            onValueChange={(value) => onPageSizeChange(Number(value))}
            disabled={disabled}
          >
            <SelectTrigger size="sm" aria-label="Rows per page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZE_OPTIONS.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size} per page
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      {totalPages > 1 ? (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="First page"
            onClick={() => goTo(1)}
            disabled={page <= 1 || disabled}
          >
            <ChevronsLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous"
            onClick={() => goTo(page - 1)}
            disabled={page <= 1 || disabled}
          >
            <ChevronLeft />
          </Button>
          {pageWindow(page, totalPages).map((entry, index) =>
            entry === "…" ? (
              <span key={`gap-${index}`} aria-hidden className="text-muted-foreground w-9 text-center text-sm">
                …
              </span>
            ) : (
              <Button
                key={entry}
                variant={entry === page ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={`Page ${entry}`}
                aria-current={entry === page ? "page" : undefined}
                onClick={() => goTo(entry)}
                disabled={disabled}
                className="font-mono tabular-nums"
              >
                {entry}
              </Button>
            ),
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next"
            onClick={() => goTo(page + 1)}
            disabled={page >= totalPages || disabled}
          >
            <ChevronRight />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Last page"
            onClick={() => goTo(totalPages)}
            disabled={page >= totalPages || disabled}
          >
            <ChevronsRight />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
