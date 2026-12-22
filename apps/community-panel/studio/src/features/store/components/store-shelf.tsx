"use client";

import { useEffect, useMemo, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search, SlidersHorizontal, Store, X } from "lucide-react";
import { STORE_SORTS, type PriceCurrency, type StoreProduct, type StoreSort } from "@apeyron-engineering/store-contract";
import { storeFailure, useStoreKinds, useStoreShelf, useStoreStatus } from "@/api/store";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/utils";
import { useDebouncedValue } from "@/hooks/debounce";
import { STORE_CURRENCY } from "../currency";
import { useStoreLabels } from "../use-store-labels";
import { EMPTY_FILTERS, StoreFilterPanel, countFilters, type ShelfFilters } from "./store-filter-panel";
import { storeFailureState } from "./store-failure";
import { StoreProductCard } from "./store-product-card";
import { StoreProductDialog } from "./store-product-dialog";
import type { StoreProductStateProps } from "./store-state";

const SEARCH_DEBOUNCE_MS = 300;

/** The details: with `Details`, the dialog's tags, note and buttons come from its one derivation of the product's state. */
function ProductDialog({ Details, storeName, action, ...details }: ComponentProps<typeof StoreProductDialog> & {
  Details?: ComponentType<StoreProductStateProps>;
  storeName: string;
}) {
  if (!Details) return <StoreProductDialog {...details} action={action} />;
  return (
    <Details product={details.product} storeName={storeName}>
      {(slots) => <StoreProductDialog {...details} {...slots} />}
    </Details>
  );
}

/** Euros as typed (`4,20`, `15`) as the cents the shelf filters on; nothing when blank or not a number. */
function euroCents(value: string): number | undefined {
  const normalised = value.trim().replace(",", ".");
  const amount = normalised ? Number(normalised) : NaN;
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : undefined;
}

/** The grid and its skeleton break at the same widths, so loading never reflows the shelf. */
function shelfGrid(panelOpen: boolean): string {
  return cn(
    "grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3",
    panelOpen ? "2xl:grid-cols-4" : "xl:grid-cols-4 2xl:grid-cols-5",
  );
}

/** What a workspace holds of a product: owned, or refunded while its installed copy stays. */
export type StoreHolding = "owned" | "refunded";

/**
 * The shelf: search, order and filters, every one applied by the store, never here. A filter change
 * dims the products already shown until the store answers; more load on request.
 */
export function StoreShelf({ action, details: Details, holding, currencies, onStoreName }: {
  action?: (product: StoreProduct) => ReactNode;
  /** What the workspace holds of a product, when the shelf's own `owned` does not say it all. */
  holding?: (product: StoreProduct) => StoreHolding | null;
  /** The details' state (tags, status sentence and buttons) instead of `action`, when given. */
  details?: ComponentType<StoreProductStateProps>;
  /** The currencies the store sells in: the filter offers them only when there is a choice. */
  currencies: readonly PriceCurrency[];
  /** The name the store gave itself in the page shown, or null; the screen words its header with it. */
  onStoreName?: (name: string | null) => void;
}) {
  const t = useTranslations("Store");
  const labels = useStoreLabels();
  const holdingOf = (product: StoreProduct): StoreHolding | null => holding?.(product) ?? (product.owned ? "owned" : null);
  const [filters, setFilters] = useState<ShelfFilters>(EMPTY_FILTERS);
  const [text, setText] = useState("");
  const search = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const minPrice = useDebouncedValue(euroCents(filters.minPrice), SEARCH_DEBOUNCE_MS);
  const maxPrice = useDebouncedValue(euroCents(filters.maxPrice), SEARCH_DEBOUNCE_MS);
  const [sort, setSort] = useState<StoreSort>("featured");
  const [panelOpen, setPanelOpen] = useState(false);
  const [opened, setOpened] = useState<{ id: string; open: boolean } | null>(null);

  const kinds = useStoreKinds();
  const status = useStoreStatus();
  const addressName = status.data?.enabled ? status.data.name : "";
  const priced = minPrice !== undefined || maxPrice !== undefined || sort === "price_asc" || sort === "price_desc";
  const products = useStoreShelf({
    kinds: filters.kinds,
    search,
    sort,
    // The bracket and price sorts read euros, as their labels say; currencies never convert.
    currency: priced ? STORE_CURRENCY : undefined,
    minPrice,
    maxPrice,
    currencies: filters.currencies,
    availability: filters.availability ?? undefined,
    hideOwned: filters.hideOwned,
  });

  // Pages are offsets, so a shelf that changed between them can repeat a product.
  const loaded = useMemo(
    () => [...new Map(products.data?.pages.flatMap((page) => page.items).map((item) => [item.id, item])).values()],
    [products.data],
  );
  const total = products.data?.pages[0]?.total ?? 0;
  const active = countFilters(filters);
  const filtered = active > 0 || Boolean(search);
  const openedProduct = loaded.find((product) => product.id === opened?.id);
  const { minPrice: min, maxPrice: max } = filters;
  const priceRange = min && max ? t("priceBetween", { min, max }) : min ? t("priceFrom", { min }) : t("priceUpTo", { max });
  const change = (next: Partial<ShelfFilters>) => setFilters((current) => ({ ...current, ...next }));
  const clear = () => {
    setFilters(EMPTY_FILTERS);
    setText("");
  };

  const failure = storeFailure(products.error);
  const givenName = products.data?.pages[0]?.store?.name ?? null;
  const storeName = givenName ?? addressName;
  useEffect(() => onStoreName?.(givenName), [givenName, onStoreName]);

  if (kinds.isSuccess && kinds.data.length === 0) {
    return <EmptyState fill tone="info" icon={Store} title={t("emptyTitle")} description={t("comingSoon")} />;
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex items-center gap-3 lg:contents">
          <Button
            type="button"
            size="icon"
            variant={panelOpen || active ? "default" : "secondary"}
            aria-label={panelOpen ? t("hideFilters") : t("showFilters")}
            aria-expanded={panelOpen}
            className="shrink-0 lg:order-1"
            onClick={() => setPanelOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
            {active ? (
              <span className="bg-primary text-primary-foreground ring-background absolute -top-1 -right-1 grid size-5 place-items-center rounded-full text-[0.65rem] font-semibold ring-2">
                {active}
              </span>
            ) : null}
          </Button>
          <Select value={sort} onValueChange={(value) => setSort(value as StoreSort)}>
            <SelectTrigger aria-label={t("sortLabel")} className="min-w-0 flex-1 lg:order-3 lg:w-56 lg:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STORE_SORTS.map((value) => (
                <SelectItem key={value} value={value}>{t(`sorts.${value}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="relative w-full min-w-0 lg:order-2 lg:flex-1">
          <Search aria-hidden className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
          <Input
            type="search"
            aria-label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="pl-10"
          />
        </div>
      </div>

      {active ? (
        <div className="flex flex-wrap items-center gap-2">
          {filters.kinds.map((kind) => (
            <FilterChip
              key={kind}
              label={labels.kindFilter(kind)}
              onRemove={() => change({ kinds: filters.kinds.filter((value) => value !== kind) })}
            />
          ))}
          {filters.minPrice || filters.maxPrice ? (
            <FilterChip label={priceRange} onRemove={() => change({ minPrice: "", maxPrice: "" })} />
          ) : null}
          {filters.currencies.map((currency) => (
            <FilterChip
              key={currency}
              label={labels.currency(currency)}
              onRemove={() => change({ currencies: filters.currencies.filter((value) => value !== currency) })}
            />
          ))}
          {filters.availability ? (
            <FilterChip label={t(`filters.availabilities.${filters.availability}`)} onRemove={() => change({ availability: null })} />
          ) : null}
          {filters.hideOwned ? <FilterChip label={t("hideOwnedChip")} onRemove={() => change({ hideOwned: false })} /> : null}
          <Button variant="secondary" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>
            {t("clearAll")}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col gap-4 lg:flex-row lg:items-start">
        {panelOpen ? (
          <div className="shrink-0 lg:sticky lg:top-2 lg:w-80">
            <StoreFilterPanel kinds={kinds.data ?? []} currencies={currencies} filters={filters} onChange={change} />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-4 lg:self-stretch">
          {products.isError ? (
            <EmptyState
              fill
              {...storeFailureState(products.error)}
              title={t("loadFailed")}
              description={failure ? t(`failures.${failure}`, { name: storeName }) : undefined}
              onRetry={() => void products.refetch()}
              retryLabel={t("tryAgain")}
            />
          ) : products.isPending ? (
            <ShelfSkeleton count={10} panelOpen={panelOpen} />
          ) : loaded.length === 0 ? (
            <EmptyState
              fill
              tone="info"
              icon={Search}
              title={t("noResultsTitle")}
              description={filtered ? t("noResultsFiltered") : t("comingSoon")}
              action={filtered ? <Button variant="secondary" size="sm" onClick={clear}>{t("clearFilters")}</Button> : undefined}
            />
          ) : (
            <>
              <p role="status" className="text-label">{t("productCount", { count: total })}</p>
              <div
                className={cn(
                  shelfGrid(panelOpen),
                  "transition-opacity",
                  products.isPlaceholderData && "pointer-events-none opacity-60",
                )}
              >
                {loaded.map((product) => (
                  <StoreProductCard
                    key={product.id}
                    product={product}
                    owned={holdingOf(product) === "owned"}
                    refunded={holdingOf(product) === "refunded"}
                    action={action?.(product)}
                    onDetails={() => setOpened({ id: product.id, open: true })}
                  />
                ))}
              </div>
              {products.isFetchingNextPage ? <ShelfSkeleton count={5} panelOpen={panelOpen} /> : null}
              {products.hasNextPage ? (
                <div className="flex justify-center pt-1">
                  <Button
                    variant="secondary"
                    loading={products.isFetchingNextPage}
                    onClick={() => void products.fetchNextPage()}
                  >
                    {t("loadMore")}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {openedProduct ? (
        <ProductDialog
          product={openedProduct}
          owned={holdingOf(openedProduct) === "owned"}
          refunded={holdingOf(openedProduct) === "refunded"}
          open={opened!.open}
          onOpenChange={(open) => setOpened((current) => current && { ...current, open })}
          action={action?.(openedProduct)}
          Details={Details}
          storeName={storeName}
        />
      ) : null}
    </div>
  );
}

/** The grid's placeholder, in the card's own shape. Widths vary by slot, never at random. */
function ShelfSkeleton({ count, panelOpen }: { count: number; panelOpen: boolean }) {
  const widths = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-3/5"];
  return (
    <div className={shelfGrid(panelOpen)} aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="glass flex flex-col gap-3 overflow-hidden rounded-lg px-5 pb-4">
          <Skeleton className="-mx-5 h-64 rounded-none" />
          <Skeleton className="h-3 w-20 rounded-full" />
          <Skeleton className={cn("h-5 rounded-full", widths[index % widths.length])} />
          <Skeleton className="h-3 w-full rounded-full" />
          <Skeleton className="mt-auto h-5 w-14 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** One criterion the shelf is filtered by, and the way out of it. */
function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useTranslations("Store");
  return (
    <span className="bg-primary/15 text-primary text-caption inline-flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("removeFilter", { label })}
        className="hover:bg-primary/20 grid size-5 place-items-center rounded-full transition-colors outline-none"
      >
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}
