"use client";

import { useTranslations } from "next-intl";
import type { StoreSkinPreview } from "@apeyron-engineering/store-contract";
import { usePresetSkin } from "@/api/preset-skins";
import { SkinStage } from "@/components/minecraft/skin-stage";
import { DEFAULT_DISPLAY } from "@/components/minecraft/skin-display";
import { KindGlyph } from "./kind-glyph";
import { StoreCardStage } from "./store-card-stage";
import { StoreImage } from "./store-image";

/**
 * A preset skin on the shelf: its flat render on a card, standing in 3D when `live` and the engine
 * lets the workspace preview it. Only the details are live, so a shelf holds one WebGL context.
 */
export function StoreSkinHero({
  skin,
  count,
  live = false,
  className,
}: {
  skin: StoreSkinPreview;
  count?: number;
  live?: boolean;
  className?: string;
}) {
  const t = useTranslations("Store.product");
  const preset = usePresetSkin(live ? skin.key : null, { retry: false });
  return (
    <StoreCardStage className={className} corner={count === undefined ? null : t("skinCount", { count })}>
      <div
        aria-hidden
        className="absolute bottom-5 left-1/2 h-3 w-24 -translate-x-1/2 rounded-full bg-black/45 blur-md"
      />
      {live && preset.data?.sourceUrl ? (
        <div className="absolute inset-0 flex flex-col">
          <SkinStage skin="" skinUrlOverride={preset.data.sourceUrl} display={DEFAULT_DISPLAY} />
        </div>
      ) : skin.imageUrl ? (
        <StoreImage
          address={skin.imageUrl}
          fallback={<KindGlyph kind="skin" className="size-9" />}
          pixelated
          className="absolute inset-0 m-auto h-full p-5"
        />
      ) : (
        <KindGlyph kind="skin" className="size-9" />
      )}
    </StoreCardStage>
  );
}

/** The skin's flat render in small. */
export function SkinThumb({ skin }: { skin: StoreSkinPreview }) {
  const glyph = <KindGlyph kind="skin" />;
  return skin.imageUrl ? (
    <StoreImage address={skin.imageUrl} fallback={glyph} pixelated className="h-full p-1" />
  ) : (
    glyph
  );
}
