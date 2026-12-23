"use client";

import { useCallback, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import type { StoreProduct } from "@apeyron-engineering/store-contract";
import { storeFailure, type useStoreShelf } from "@/api/store";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/utils";
import { storeFailureState } from "./store-failure";
import { StoreProductCard } from "./store-product-card";

const PREFETCH_MARGIN = "200px";

function shelfGrid(wideOpen: boolean): string {
  return cn(
    "grid auto-rows-fr gap-4 sm:grid-cols-2",
    wideOpen ? "xl:grid-cols-3 2xl:grid-cols-4" : "lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5",
  );
}

function ShelfSkeleton({ count, wideOpen }: Readonly<{ count: number; wideOpen: boolean }>) {
  const widths = ["w-3/4", "w-1/2", "w-2/3", "w-5/6", "w-3/5"];
  return (
    <div className={shelfGrid(wideOpen)} aria-hidden>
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

// An observer's margin is lost on a clipping ancestor, so the scrolling one has to be its root.
function scrollingAncestor(element: Element): Element | null {
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(node).overflowY);
    if (scrolls && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

type Shelf = ReturnType<typeof useStoreShelf>;

function useFailureMessage(products: Shelf, storeName: string): string | null {
  const t = useTranslations("Store");
  if (!products.isError || products.isLoadingError) return null;
  const failure = storeFailure(products.error);
  if (failure) return t(`failures.${failure}`, { name: storeName });
  return products.isFetchNextPageError ? t("loadMoreFailed") : t("loadFailed");
}

function ShelfEnd({ products, failure }: Readonly<{ products: Shelf; failure: string | null }>) {
  const t = useTranslations("Store");
  const { fetchNextPage } = products;
  const observe = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
        },
        { root: scrollingAncestor(element), rootMargin: PREFETCH_MARGIN },
      );
      observer.observe(element);
      return () => observer.disconnect();
    },
    [fetchNextPage],
  );
  if (failure) {
    const retry = () =>
      products.isFetchNextPageError
        ? fetchNextPage({ cancelRefetch: false })
        : products.refetch({ cancelRefetch: false });
    return (
      <div className="flex flex-wrap items-center justify-center gap-3">
        <p className="text-body text-muted-foreground">{failure}</p>
        <Button variant="secondary" size="sm" loading={products.isFetching} onClick={() => void retry()}>
          {t("tryAgain")}
        </Button>
      </div>
    );
  }
  if (!products.hasNextPage || products.fetchStatus !== "idle") return null;
  return (
    <div key={products.data?.pages.length} ref={observe} data-slot="store-shelf-end" className="h-px" aria-hidden />
  );
}

interface ShelfProps {
  products: Shelf;
  loaded: StoreProduct[];
  total: number;
  filtered: boolean;
  wideOpen: boolean;
  storeName: string;
  holdingOf: (product: StoreProduct) => "owned" | "refunded" | null;
  action?: (product: StoreProduct) => ReactNode;
  onClearFilters: () => void;
  onDetails: (product: StoreProduct) => void;
}

function ShelfBody({
  products,
  loaded,
  total,
  filtered,
  wideOpen,
  storeName,
  holdingOf,
  action,
  onClearFilters,
  onDetails,
  failure,
}: Readonly<ShelfProps & { failure: string | null }>) {
  const t = useTranslations("Store");
  if (products.isLoadingError) {
    const known = storeFailure(products.error);
    return (
      <EmptyState
        fill
        {...storeFailureState(products.error)}
        title={t("loadFailed")}
        description={known ? t(`failures.${known}`, { name: storeName }) : undefined}
        onRetry={() => void products.refetch()}
        retryLabel={t("tryAgain")}
      />
    );
  }
  if (products.isPending) return <ShelfSkeleton count={10} wideOpen={wideOpen} />;
  return (
    <>
      {loaded.length === 0 ? (
        <EmptyState
          fill
          tone="info"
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
      ) : (
        <>
          <p role="status" className="text-label">
            {t("productCount", { count: total })}
          </p>
          <div className={shelfGrid(wideOpen)}>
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
        </>
      )}
      {products.isFetchingNextPage ? <ShelfSkeleton count={5} wideOpen={wideOpen} /> : null}
      <ShelfEnd products={products} failure={failure} />
    </>
  );
}

export function ShelfResults(props: Readonly<ShelfProps>) {
  const t = useTranslations("Store");
  const { products, storeName } = props;
  const failure = useFailureMessage(products, storeName);
  const loading = products.isPending || products.isFetchingNextPage || (products.isError && products.isFetching);
  return (
    <>
      <ShelfBody {...props} failure={failure} />
      <p role="status" className="sr-only">
        {loading ? t("loadingProducts") : failure}
      </p>
    </>
  );
}
