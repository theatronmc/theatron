"use client";

import { rarityStageLight } from "@/components/item-display/item-rarity";
import { productArtwork, type ArtworkSource } from "@/lib/store-product-artwork";
import { KindGlyph } from "./kind-glyph";
import { StoreCardStage, StoreThumbStage } from "./store-card-stage";
import { StoreImage } from "./store-image";
import { ItemRender, StoreItemHero } from "./store-item-hero";
import { SkinThumb, StoreSkinHero } from "./store-skin-hero";

export function StoreProductMedia({
  product,
  live,
  cornerSide,
  className,
}: Readonly<{
  product: ArtworkSource;
  live?: boolean;
  cornerSide?: "left" | "right";
  className?: string;
}>) {
  const artwork = productArtwork(product);
  const glyph = <KindGlyph kind={product.kind} className="size-9" />;
  switch (artwork.kind) {
    case "skin":
      return <StoreSkinHero skin={artwork.skin} count={artwork.count} live={live} className={className} />;
    case "item":
      return (
        <StoreItemHero preview={artwork.preview} count={artwork.count} cornerSide={cornerSide} className={className} />
      );
    case "cover":
      return (
        <StoreCardStage className={className}>
          <div className="absolute inset-0 flex items-center justify-center p-[8%]">
            <StoreImage address={artwork.url} fallback={glyph} className="drop-shadow-[0_12px_24px_rgb(0_0_0/0.45)]" />
          </div>
        </StoreCardStage>
      );
    case "icon":
      return (
        <StoreCardStage className={className}>
          <div className="bg-background/50 grid size-20 place-items-center rounded-lg border border-white/10">
            {glyph}
          </div>
        </StoreCardStage>
      );
  }
}

export function StoreProductThumb({ product }: Readonly<{ product: ArtworkSource }>) {
  const artwork = productArtwork(product);
  const glyph = <KindGlyph kind={product.kind} />;
  switch (artwork.kind) {
    case "skin":
      return (
        <StoreThumbStage>
          <SkinThumb skin={artwork.skin} />
        </StoreThumbStage>
      );
    case "item":
      return (
        <StoreThumbStage style={rarityStageLight(artwork.preview.rarity)}>
          <ItemRender preview={artwork.preview} className="size-full p-1" />
        </StoreThumbStage>
      );
    case "cover":
      return (
        <StoreThumbStage>
          <StoreImage address={artwork.url} fallback={glyph} className="p-1.5" />
        </StoreThumbStage>
      );
    case "icon":
      return <StoreThumbStage>{glyph}</StoreThumbStage>;
  }
}
