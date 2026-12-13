"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { normalizeItemModel } from "@apeyron-engineering/shared-types";
import { ItemPreview } from "@/components/item-display/item-preview";
import {
  useAuthoringAssetContents,
  useAuthoringAssetContent,
} from "@/api/authoring-assets";

export function useObjectUrl(blob: Blob | null | undefined) {
  const [value, setValue] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setValue({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return value?.blob === blob ? value?.url : undefined;
}

export function useObjectUrls(blobs: readonly Blob[]) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = blobs.map((blob) => URL.createObjectURL(blob));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [blobs]);
  return urls.length === blobs.length ? urls : [];
}

/** Converts authorized immutable assets into browser-local preview inputs. */
export function ItemAssetPreview({
  textureHash,
  textureHashes,
  modelHash,
  textureOverrides,
  modelValue,
  interactive = false,
  zoom,
  className,
}: {
  textureHash: string | null;
  textureHashes?: string[];
  modelHash?: string | null;
  textureOverrides?: readonly (Blob | undefined)[];
  modelValue?: unknown;
  interactive?: boolean;
  zoom?: number;
  className?: string;
}) {
  const t = useTranslations("ItemAssetPreview");
  const hashes = textureHashes?.length ? textureHashes : textureHash ? [textureHash] : [];
  const textureAssets = useAuthoringAssetContents(hashes);
  const modelAsset = useAuthoringAssetContent(modelHash);
  const textureData = useStableArray(textureAssets.map((asset, index) => textureOverrides?.[index] ?? asset.data));
  const textureBlobs = useMemo(
    () => textureData.filter((blob): blob is Blob => !!blob),
    [textureData],
  );
  const textureUrls = useObjectUrls(textureBlobs);
  const previewTextureUrls = useMemo(
    () => Object.fromEntries(textureUrls.map((url, index) => [`layer${index}`, url])),
    [textureUrls],
  );
  const [model, setModel] = useState<{ blob: Blob; value: unknown } | null>(
    null,
  );
  const [invalidModel, setInvalidModel] = useState<Blob | null>(null);
  useEffect(() => {
    if (modelValue !== undefined) return;
    const blob = modelAsset.data;
    if (!blob) return;
    let active = true;
    void blob
      .text()
      .then((text) => {
        const parsed: unknown = JSON.parse(text);
        if (!normalizeItemModel(parsed, "theatron:preview")) {
          throw new Error("Unsupported model");
        }
        if (active) setModel({ blob, value: parsed });
      })
      .catch(() => {
        if (active) setInvalidModel(blob);
      });
    return () => {
      active = false;
    };
  }, [modelAsset.data, modelValue]);
  const validOverride =
    modelValue === undefined || !!normalizeItemModel(modelValue, "theatron:preview");
  if (
    textureAssets.some((asset, index) => !textureOverrides?.[index] && asset.isError) ||
    (modelValue === undefined && modelAsset.isError) ||
    !validOverride ||
    (invalidModel && invalidModel === modelAsset.data)
  ) {
    return (
      <div className={className}>
        <p className="grid h-full place-items-center p-5 text-center text-sm text-muted-foreground">
          {t("unavailable")}
        </p>
      </div>
    );
  }
  if (
    textureAssets.some((asset, index) => !textureOverrides?.[index] && asset.isPending) ||
    (modelValue === undefined && modelHash && (!model || model.blob !== modelAsset.data))
  ) {
    return (
      <div className={className}>
        <p
          role="status"
          className="grid h-full place-items-center text-sm text-muted-foreground"
        >
          {t("loading")}
        </p>
      </div>
    );
  }
  return (
    <ItemPreview
      textureUrl={textureUrls[0]}
      textureUrls={previewTextureUrls}
      model={
        modelValue ?? (modelHash && model && model.blob === modelAsset.data
          ? model.value
          : undefined)
      }
      interactive={interactive}
      zoom={zoom}
      className={className}
    />
  );
}

function useStableArray<T>(values: readonly T[]): readonly T[] {
  const stable = useRef(values);
  if (stable.current.length !== values.length || stable.current.some((value, index) => value !== values[index])) {
    stable.current = values;
  }
  return stable.current;
}
