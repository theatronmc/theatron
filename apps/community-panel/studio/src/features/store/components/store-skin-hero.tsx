"use client";

import { useTranslations } from "next-intl";
import { usePresetSkin } from "@/api/preset-skins";
import { SkinStage } from "@/components/minecraft/skin-stage";
import { DEFAULT_DISPLAY } from "@/components/minecraft/skin-display";
import { KindGlyph } from "./kind-glyph";
import { StoreCardStage } from "./store-card-stage";
import { StoreImage } from "./store-image";

/**
 * A preset skin on the shelf: its flat thumbnail on a card, standing in 3D when `live`. Only the
 * details are live, so a shelf of skins never holds more than one WebGL context.
 */
export function StoreSkinHero({ skinKey, count, live = false, className }: {
  skinKey: string;
  count?: number;
  live?: boolean;
  className?: string;
}) {
  const t = useTranslations("Store.product");
  const skin = usePresetSkin(skinKey);
  return (
    <StoreCardStage className={className} corner={count === undefined ? null : t("skinCount", { count })}>
      <div aria-hidden className="absolute bottom-5 left-1/2 h-3 w-24 -translate-x-1/2 rounded-full bg-black/45 blur-md" />
      {live && skin.data?.sourceUrl ? (
        <div className="absolute inset-0 flex flex-col">
          <SkinStage skin="" skinUrlOverride={skin.data.sourceUrl} display={DEFAULT_DISPLAY} />
        </div>
      ) : skin.data?.thumbnailUrl ? (
        <StoreImage
          address={skin.data.thumbnailUrl}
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

/** The skin's thumbnail in small. */
export function SkinThumb({ skinKey }: { skinKey: string }) {
  const skin = usePresetSkin(skinKey);
  const glyph = <KindGlyph kind="skin" />;
  return skin.data?.thumbnailUrl ? (
    <StoreImage address={skin.data.thumbnailUrl} fallback={glyph} pixelated className="h-full p-1" />
  ) : (
    glyph
  );
}
