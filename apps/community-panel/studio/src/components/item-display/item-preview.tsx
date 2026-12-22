"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

function ItemPreviewLoading() {
  const t = useTranslations("ItemPreview");
  return (
    <div
      role="status"
      className="flex size-full items-center justify-center p-4 text-center text-xs text-muted-foreground"
    >
      {t("loading")}
    </div>
  );
}

export const ItemPreview = dynamic(() => import("./item-preview-canvas").then((module) => module.ItemPreview), {
  ssr: false,
  loading: ItemPreviewLoading,
});
