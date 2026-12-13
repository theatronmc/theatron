"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export const PAGE_SIZE = 10;
export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export type SortOrder = "asc" | "desc";

export interface ListSort {
  id: string;
  order: SortOrder;
}

const LIST_KEYS = ["search", "page", "size", "sort", "order"] as const;

/** Stores list state in the URL. Each update drops one-shot flags and replaces the history entry. */
export function useListParams<F extends string = never>(
  options: { defaultSort?: ListSort; filters?: readonly F[] } = {},
) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const defaultSortId = options.defaultSort?.id;
  const defaultOrder = options.defaultSort?.order;
  // A string, so an inline `filters` array does not change the callbacks' identity every render.
  const filterKeys = (options.filters ?? []).join(",");

  const search = params.get("search") ?? "";
  const currentPage = Math.max(1, Number(params.get("page")) || 1);
  const requestedSize = Number(params.get("size"));
  const pageSize = (PAGE_SIZE_OPTIONS as readonly number[]).includes(requestedSize)
    ? requestedSize
    : PAGE_SIZE;
  const sortId = params.get("sort");
  const orderParam = params.get("order");
  const sort = useMemo<ListSort | null>(() => {
    if (sortId) return { id: sortId, order: orderParam === "asc" ? "asc" : "desc" };
    return defaultSortId && defaultOrder ? { id: defaultSortId, order: defaultOrder } : null;
  }, [defaultOrder, defaultSortId, orderParam, sortId]);

  const filters = useMemo(
    () =>
      Object.fromEntries(
        filterKeys
          .split(",")
          .filter(Boolean)
          .map((key) => [key, params.get(key)]),
      ) as Record<F, string | null>,
    [filterKeys, params],
  );

  const update = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams();
      for (const key of [...LIST_KEYS, ...filterKeys.split(",").filter(Boolean)]) {
        const value = key in patch ? patch[key] : params.get(key);
        if (value) next.set(key, value);
      }
      if (!("page" in patch)) next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    },
    [filterKeys, params, pathname, router],
  );

  const onSearchChange = useCallback(
    (value: string) => update({ search: value || null }),
    [update],
  );

  const onPageChange = useCallback(
    (page: number) => update({ page: page > 1 ? String(page) : null }),
    [update],
  );

  const onPageSizeChange = useCallback(
    (size: number) => update({ size: size === PAGE_SIZE ? null : String(size) }),
    [update],
  );

  const onSortChange = useCallback(
    (next: ListSort) =>
      update(
        next.id === defaultSortId && next.order === defaultOrder
          ? { sort: null, order: null }
          : { sort: next.id, order: next.order },
      ),
    [defaultOrder, defaultSortId, update],
  );

  const onFilterChange = useCallback(
    (key: F, value: string | null) => update({ [key]: value }),
    [update],
  );

  const clearFilters = useCallback(
    () =>
      update(
        Object.fromEntries(
          filterKeys
            .split(",")
            .filter(Boolean)
            .map((key) => [key, null]),
        ),
      ),
    [filterKeys, update],
  );

  return {
    search,
    currentPage,
    pageSize,
    offset: (currentPage - 1) * pageSize,
    limit: pageSize,
    sort,
    filters,
    onSearchChange,
    onPageChange,
    onPageSizeChange,
    onSortChange,
    onFilterChange,
    clearFilters,
  };
}
