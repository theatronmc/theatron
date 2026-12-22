"use client";

import { useTranslations } from "next-intl";
import type { StoreItemPreview } from "@apeyron-engineering/store-contract";
import { RarityBadge, rarityStageLight } from "@/components/item-display/item-rarity";
import { KindGlyph } from "./kind-glyph";
import { StoreCardStage } from "./store-card-stage";
import { StoreImage } from "./store-image";

export function StoreItemHero({
  preview,
  count,
  cornerSide = "right",
  className,
}: Readonly<{
  preview: StoreItemPreview;
  count?: number;
  cornerSide?: "left" | "right";
  className?: string;
}>) {
  const t = useTranslations("Store.product");
  return (
    <StoreCardStage
      className={className}
      style={rarityStageLight(preview.rarity)}
      corner={count === undefined ? null : t("itemCount", { count })}
    >
      {count === undefined ? (
        <RarityBadge
          rarity={preview.rarity}
          className={cornerSide === "left" ? "absolute top-3 left-3 z-10" : "absolute top-3 right-3 z-10"}
        />
      ) : null}
      <ItemRender preview={preview} className="size-full p-6" />
    </StoreCardStage>
  );
}

export function ItemRender({ preview, className }: Readonly<{ preview: StoreItemPreview; className?: string }>) {
  const t = useTranslations("Store.product");
  const placeholder = <KindGlyph kind="item" className="size-9" />;
  if (!preview.imageUrl) return placeholder;
  return <StoreImage address={preview.imageUrl} alt={t("itemImage")} fallback={placeholder} className={className} />;
}
