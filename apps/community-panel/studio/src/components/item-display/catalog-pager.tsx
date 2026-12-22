"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** The numbered page list a card-grid catalogue's pager shows: first, last, current, and its neighbours. */
type PaginationItem = number | "ellipsis";

function paginationItems(currentPage: number, totalPages: number): PaginationItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const pages = new Set<number>([1, totalPages, currentPage]);
  if (currentPage > 2) pages.add(currentPage - 1);
  if (currentPage < totalPages - 1) pages.add(currentPage + 1);

  const sorted = [...pages].sort((a, b) => a - b);
  return sorted.flatMap((page, index) => {
    const previous = sorted[index - 1] ?? page;
    return index > 0 && page - previous > 1 ? ["ellipsis", page as PaginationItem] : [page as PaginationItem];
  });
}

/**
 * The numbered pager under both item catalogues (the workspace library and the platform's), over a
 * server-side offset page. `disabled` holds it still while the next page is loading.
 */
export function CatalogPager({
  label,
  total,
  pageSize,
  offset,
  disabled,
  onOffset,
}: {
  label: string;
  total: number;
  pageSize: number;
  offset: number;
  disabled?: boolean;
  onOffset: (offset: number) => void;
}) {
  const t = useTranslations("ItemCatalogPager");
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.floor(offset / pageSize) + 1;
  return (
    <nav aria-label={label} className="mt-auto flex shrink-0 items-center justify-center gap-1 pt-6">
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("previous")}
        disabled={currentPage === 1 || disabled}
        onClick={() => onOffset(Math.max(0, offset - pageSize))}
      >
        <ChevronLeft className="size-4" />
      </Button>
      {paginationItems(currentPage, totalPages).map((page, index) =>
        page === "ellipsis" ? (
          <span
            key={`ellipsis-${index}`}
            className="flex size-9 items-center justify-center text-xs text-muted-foreground"
          >
            …
          </span>
        ) : (
          <Button
            key={page}
            size="icon-sm"
            variant={page === currentPage ? "default" : "ghost"}
            aria-label={t("page", { page })}
            aria-current={page === currentPage ? "page" : undefined}
            disabled={disabled}
            onClick={() => onOffset((page - 1) * pageSize)}
          >
            {page}
          </Button>
        ),
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("next")}
        disabled={currentPage === totalPages || disabled}
        onClick={() => onOffset(offset + pageSize)}
      >
        <ChevronRight className="size-4" />
      </Button>
    </nav>
  );
}
