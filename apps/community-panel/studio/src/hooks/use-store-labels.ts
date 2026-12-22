"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { PriceCurrency, ProductKind, StoreProduct } from "@apeyron-engineering/store-contract";

export function useStoreLabels() {
  const t = useTranslations("Store");
  return useMemo(() => {
    const kind = (value: ProductKind) => t(`kind.${value}`);
    return {
      kind,
      kindFilter: (value: ProductKind) => t(`kindFilter.${value}`),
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
