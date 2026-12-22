"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import type { StoreProduct, StoreSort } from "@apeyron-engineering/store-contract";
import { useStoreKinds, useStoreShelf, useStoreStatus } from "@/api/store";
import { EmptyState } from "@/components/ui/empty-state";
import { useDebouncedValue } from "@/hooks/debounce";
import { EMPTY_FILTERS, StoreFilterPanel, countFilters, type ShelfFilters } from "./store-filter-panel";
import { ShelfResults } from "./store-shelf-results";
import { ActiveFilters, ShelfControls } from "./store-shelf-controls";
import { StoreProductDialog } from "@/components/store/store-product-dialog";

const SEARCH_DEBOUNCE_MS = 300;

/** Euros as typed (`4,20`, `15`) as the cents the shelf filters on; nothing when blank or not a number. */
function euroCents(value: string): number | undefined {
  const normalised = value.trim().replace(",", ".");
  const amount = normalised ? Number(normalised) : NaN;
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : undefined;
}

/** What a workspace holds of a product: owned, or refunded while its installed copy stays. */
export type StoreHolding = "owned" | "refunded";

/**
 * The shelf: search, order and filters, every one applied by the store, never here. A filter change
 * dims the products already shown until the store answers; more load on request.
 */
export function StoreShelf({
  action,
  detailsAction,
  holding,
  onStoreName,
}: Readonly<{
  action?: (product: StoreProduct) => ReactNode;
  /** What the workspace holds of a product, when the shelf's own `owned` does not say it all. */
  holding?: (product: StoreProduct) => StoreHolding | null;
  /** The details' control instead of `action`, when given. */
  detailsAction?: (product: StoreProduct) => ReactNode;
  /** The name the store gave itself in the page shown, or null; the screen words its header with it. */
  onStoreName?: (name: string | null) => void;
}>) {
  const t = useTranslations("Store");
  const holdingOf = (product: StoreProduct): StoreHolding | null =>
    holding?.(product) ?? (product.owned ? "owned" : null);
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
    currency: priced ? "EUR" : undefined,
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
  const change = (next: Partial<ShelfFilters>) => setFilters((current) => ({ ...current, ...next }));
  const clear = () => {
    setFilters(EMPTY_FILTERS);
    setText("");
  };

  const givenName = products.data?.pages[0]?.store?.name ?? null;
  const storeName = givenName ?? addressName;
  useEffect(() => onStoreName?.(givenName), [givenName, onStoreName]);

  if (kinds.isSuccess && kinds.data.length === 0) {
    return <EmptyState icon={Store} title={t("emptyTitle")} description={t("comingSoon")} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <ShelfControls
        panelOpen={panelOpen}
        active={active}
        sort={sort}
        text={text}
        onTogglePanel={() => setPanelOpen((open) => !open)}
        onSortChange={setSort}
        onTextChange={setText}
      />

      {active ? (
        <ActiveFilters filters={filters} onChange={change} onClearAll={() => setFilters(EMPTY_FILTERS)} />
      ) : null}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {panelOpen ? (
          <div className="shrink-0 lg:sticky lg:top-2 lg:w-80">
            <StoreFilterPanel kinds={kinds.data ?? []} filters={filters} onChange={change} />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <ShelfResults
            products={products}
            loaded={loaded}
            total={total}
            filtered={filtered}
            panelOpen={panelOpen}
            storeName={storeName}
            holdingOf={holdingOf}
            action={action}
            onClearFilters={clear}
            onDetails={(product) => setOpened({ id: product.id, open: true })}
          />
        </div>
      </div>

      {openedProduct ? (
        <StoreProductDialog
          product={openedProduct}
          owned={holdingOf(openedProduct) === "owned"}
          refunded={holdingOf(openedProduct) === "refunded"}
          action={(detailsAction ?? action)?.(openedProduct)}
          open={opened?.open ?? false}
          onOpenChange={(open) => setOpened((current) => current && { ...current, open })}
        />
      ) : null}
    </div>
  );
}
