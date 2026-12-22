import type { StoreShelfQuery } from "./index.ts";

/**
 * The query string a shelf read carries: arrays travel as CSV, empty values stay out. One
 * spelling for Studio's call to its engine and the engine's call to a store.
 */
export function storeShelfSearch(query: StoreShelfQuery): string {
  const values: Record<string, string | number | boolean | undefined> = {
    kinds: query.kinds?.join(","),
    search: query.search?.trim(),
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    currencies: query.currencies?.join(","),
    availability: query.availability,
    hideOwned: query.hideOwned || undefined,
    priceIds: query.priceIds?.join(","),
    sort: query.sort,
    currency: query.currency,
    limit: query.limit,
    offset: query.offset,
  };
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}
