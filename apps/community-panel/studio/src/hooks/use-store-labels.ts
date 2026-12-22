"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { PriceCurrency, ProductKind, StoreProduct } from "@apeyron-engineering/store-contract";

/** The store's words for kinds, products and currencies, in the reader's Interface Language. */
export function useStoreLabels() {
  const t = useTranslations("Store");
  return useMemo(() => {
    const kind = (value: ProductKind) => t(`kind.${value}`);
    return {
      kind,
      /** A kind as a shelf of products: the type filter. */
      kindFilter: (value: ProductKind) => t(`kindFilter.${value}`),
      /** What a product is: a skin or item bundle by what it holds, else its kind and subkind. */
      product: (product: Pick<StoreProduct, "kind" | "subkind" | "skins" | "items">) => {
        if (product.skins) return t("skinPack");
        if (product.items) return t("itemPack");
        return product.subkind
          ? t("withSubkind", { kind: kind(product.kind), subkind: product.subkind })
          : kind(product.kind);
      },
      currency: (currency: PriceCurrency) => t(`currency.${currency}`),
    };
  }, [t]);
}
