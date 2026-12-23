"use client";

import { useEffect, useId, useMemo, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import type { PriceCurrency, StoreProduct, StoreSort } from "@apeyron-engineering/store-contract";
import { useStoreKinds, useStoreShelf, useStoreStatus } from "@/api/store";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/components/ui/utils";
import { useDebouncedValue } from "@/hooks/debounce";
import { useShelfFilterPanel } from "@/features/store/hooks/use-shelf-filter-panel";
import { EMPTY_FILTERS, StoreFilterPanel, countFilters, type ShelfFilters } from "./store-filter-panel";
import { ShelfResults } from "./store-shelf-results";
import type { StoreProductStateProps } from "./store-state";
import { ActiveFilters, ShelfControls } from "./store-shelf-controls";
import { StoreProductDialog } from "@/components/store/store-product-dialog";
import { STORE_CURRENCY } from "@/features/store/utils/currency";

const SEARCH_DEBOUNCE_MS = 300;

function ProductDialog({
  Details,
  storeName,
  action,
  ...details
}: ComponentProps<typeof StoreProductDialog> &
  Readonly<{
    Details?: ComponentType<StoreProductStateProps>;
    storeName: string;
  }>) {
  if (!Details) return <StoreProductDialog {...details} action={action} />;
  return (
    <Details product={details.product} storeName={storeName}>
      {(slots) => <StoreProductDialog {...details} {...slots} />}
    </Details>
  );
}

function euroCents(value: string): number | undefined {
  const normalised = value.trim().replace(",", ".");
  const amount = normalised ? Number(normalised) : NaN;
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : undefined;
}

export type StoreHolding = "owned" | "refunded";

export function StoreShelf({
  action,
  details: Details,
  holding,
  currencies,
  onStoreName,
}: Readonly<{
  action?: (product: StoreProduct) => ReactNode;
  holding?: (product: StoreProduct) => StoreHolding | null;
  details?: ComponentType<StoreProductStateProps>;
  currencies: readonly PriceCurrency[];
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
  const panel = useShelfFilterPanel();
  const panelId = useId();
  const [opened, setOpened] = useState<{ id: string; open: boolean } | null>(null);

  const kinds = useStoreKinds();
  const status = useStoreStatus();
  const addressName = status.data?.enabled ? status.data.name : "";
  const priced = minPrice !== undefined || maxPrice !== undefined || sort === "price_asc" || sort === "price_desc";
  const products = useStoreShelf({
    kinds: filters.kinds,
    search,
    sort,
    currency: priced ? STORE_CURRENCY : undefined,
    minPrice,
    maxPrice,
    currencies: filters.currencies,
    availability: filters.availability ?? undefined,
    hideOwned: filters.hideOwned,
  });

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
  useEffect(() => {
    if (!products.isPending) onStoreName?.(givenName);
  }, [givenName, onStoreName, products.isPending]);

  if (kinds.isSuccess && kinds.data.length === 0) {
    return <EmptyState fill tone="info" icon={Store} title={t("emptyTitle")} description={t("comingSoon")} />;
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <ShelfControls
        panelOpen={panel.open}
        panelId={panelId}
        active={active}
        sort={sort}
        text={text}
        onTogglePanel={panel.toggle}
        onSortChange={setSort}
        onTextChange={setText}
      />

      {active ? (
        <ActiveFilters filters={filters} onChange={change} onClearAll={() => setFilters(EMPTY_FILTERS)} />
      ) : null}

      <div className="flex flex-1 flex-col gap-4 lg:flex-row lg:items-start">
        <div
          id={panelId}
          data-slot="store-filters"
          className={cn(
            "shrink-0 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-1rem)] lg:w-80 lg:overflow-y-auto",
            panel.narrowOpen ? "block" : "hidden",
            panel.wideOpen ? "lg:block" : "lg:hidden",
          )}
        >
          <StoreFilterPanel kinds={kinds.data ?? []} currencies={currencies} filters={filters} onChange={change} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-4 lg:self-stretch">
          <ShelfResults
            products={products}
            loaded={loaded}
            total={total}
            filtered={filtered}
            wideOpen={panel.wideOpen}
            storeName={storeName}
            holdingOf={holdingOf}
            action={action}
            onClearFilters={clear}
            onDetails={(product) => setOpened({ id: product.id, open: true })}
          />
        </div>
      </div>

      {openedProduct ? (
        <ProductDialog
          product={openedProduct}
          owned={holdingOf(openedProduct) === "owned"}
          refunded={holdingOf(openedProduct) === "refunded"}
          open={opened?.open ?? false}
          onOpenChange={(open) => setOpened((current) => current && { ...current, open })}
          action={action?.(openedProduct)}
          Details={Details}
          storeName={storeName}
        />
      ) : null}
    </div>
  );
}
