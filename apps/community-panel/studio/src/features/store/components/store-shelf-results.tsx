"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search, Store } from "lucide-react";
import type { StoreProduct } from "@apeyron-engineering/store-contract";
import { storeFailure, type useStoreShelf } from "@/api/store";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/utils";
import { StoreProductCard } from "./store-product-card";

/** The grid and its skeleton break at the same widths, so loading never reflows the shelf. */
function shelfGrid(panelOpen: boolean): string {
  return cn(
    "grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3",
    panelOpen ? "2xl:grid-cols-4" : "xl:grid-cols-4 2xl:grid-cols-5",
  );
}

/** The grid's placeholder, in the card's own shape. Widths vary by slot, never at random. */
function ShelfSkeleton({ count, panelOpen }: Readonly<{ count: number; panelOpen: boolean }>) {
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

/** The shelf's answer: its failure, its skeleton, its empty state, or the grid with more to load. */
export function ShelfResults({
  products,
  loaded,
  total,
  filtered,
  panelOpen,
  storeName,
  holdingOf,
  action,
  onClearFilters,
  onDetails,
}: Readonly<{
  products: ReturnType<typeof useStoreShelf>;
  loaded: StoreProduct[];
  total: number;
  filtered: boolean;
  panelOpen: boolean;
  storeName: string;
  holdingOf: (product: StoreProduct) => "owned" | "refunded" | null;
  action?: (product: StoreProduct) => ReactNode;
  onClearFilters: () => void;
  onDetails: (product: StoreProduct) => void;
}>) {
  const t = useTranslations("Store");
  if (products.isError) {
    const failure = storeFailure(products.error);
    return (
      <EmptyState
        tone="error"
        icon={Store}
        title={t("loadFailed")}
        description={failure ? t(`failures.${failure}`, { name: storeName }) : undefined}
        onRetry={() => void products.refetch()}
        retryLabel={t("tryAgain")}
      />
    );
  }
  if (products.isPending) return <ShelfSkeleton count={10} panelOpen={panelOpen} />;
  if (loaded.length === 0) {
    return (
      <EmptyState
        icon={Search}
        title={t("noResultsTitle")}
        description={filtered ? t("noResultsFiltered") : t("comingSoon")}
        action={
          filtered ? (
            <Button variant="secondary" size="sm" onClick={onClearFilters}>
              {t("clearFilters")}
            </Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <>
      <p role="status" className="text-label">
        {t("productCount", { count: total })}
      </p>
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
            onDetails={() => onDetails(product)}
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
  );
}
