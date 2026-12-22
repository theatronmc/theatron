"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { StoreProduct } from "@apeyron-engineering/store-contract";
import { BedrockCoverageBadge } from "@/components/item-display/bedrock-coverage";
import { rarityCardStyle } from "@/components/item-display/item-rarity";
import { productBedrockCoverage } from "@/lib/store-product-artwork";
import { useStoreLabels } from "@/hooks/use-store-labels";
import { HoldingBadge, StorePriceTag, useOfferLabel } from "@/components/store/price-amount";
import { StoreProductMedia } from "@/components/store/store-product-media";

/**
 * One product on the shelf: its stage, what it is, its offer and whether the workspace holds it
 * (owned, or refunded while its copy stays, which may be bought again). The whole card opens the details; `action` sits above that and acts on its own. Every
 * card has the same anatomy, so a row of mixed kinds stands at one height.
 */
export function StoreProductCard({
  product,
  owned,
  refunded = false,
  action,
  onDetails,
}: Readonly<{
  product: StoreProduct;
  owned: boolean;
  refunded?: boolean;
  action?: ReactNode;
  onDetails: () => void;
}>) {
  const t = useTranslations("Store.product");
  const labels = useStoreLabels();
  const offerLabel = useOfferLabel();
  const [price] = product.prices;
  const offer = price ? offerLabel(price) : null;
  const coverage = productBedrockCoverage(product);
  return (
    <article
      aria-label={product.title}
      className="glass relative flex h-full flex-col gap-3 overflow-hidden rounded-lg px-5 pb-4 transition-transform duration-[var(--duration-fast)] hover:-translate-y-0.5"
      style={rarityCardStyle(product.item?.rarity)}
    >
      <div className="-mx-5">
        <StoreProductMedia product={product} />
      </div>
      <div className="min-w-0 space-y-1.5">
        <p className="text-overline text-muted-foreground uppercase">{labels.product(product)}</p>
        <h2 className="text-title-3 truncate">
          {/* Stretched over the whole card, under the action. */}
          <button
            type="button"
            onClick={onDetails}
            aria-label={t("detailsFor", { title: product.title })}
            className="text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {product.title}
          </button>
        </h2>
        <p className="text-body text-muted-foreground line-clamp-2 min-h-10">{product.description}</p>
      </div>
      <div className="flex min-h-6 flex-wrap items-center gap-2">
        <HoldingBadge owned={owned} refunded={refunded} offer={offer} />
        {coverage ? <BedrockCoverageBadge coverage={coverage} /> : null}
      </div>
      <div className="mt-auto flex min-h-control-sm items-center justify-between gap-3">
        {price ? <StorePriceTag price={price} /> : <span />}
        {action ? <div className="relative z-10">{action}</div> : null}
      </div>
    </article>
  );
}
