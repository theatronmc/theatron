"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeItemModel } from "@apeyron-engineering/shared-types";
import {
  useAuthoringAssetContents,
  useAuthoringAssetContent,
} from "@/api/authoring-assets";
import { useObjectUrls } from "@/components/item-editor/item-asset-preview";
import { ItemPreview } from "./item-preview";
import { ItemPreviewProvider } from "./item-preview-context";
import type { ThumbnailJob } from "./item-thumbnail";

/**
 * The three.js half of the thumbnail queue. `ItemThumbnailProvider` loads this module lazily on
 * the first job, so a route that never shows a custom item never downloads three. Mounted once
 * and kept: the shared WebGL renderer survives between jobs instead of being rebuilt per icon.
 */
export default function ThumbnailRendererHost({
  job,
  onComplete,
}: {
  job: ThumbnailJob | null;
  onComplete: (key: string, blob: Blob | null) => void;
}) {
  return (
    <ItemPreviewProvider>
      {job ? <ThumbnailRenderer key={job.key} job={job} onComplete={onComplete} /> : null}
    </ItemPreviewProvider>
  );
}

function ThumbnailRenderer({
  job,
  onComplete,
}: {
  job: ThumbnailJob;
  onComplete: (key: string, blob: Blob | null) => void;
}) {
  const textureHashes = job.textureHashes ?? [job.textureHash];
  const textureAssets = useAuthoringAssetContents(textureHashes);
  const modelAsset = useAuthoringAssetContent(job.modelHash);
  const nextTextureBlobs = textureAssets.flatMap((asset) => asset.data ? [asset.data] : []);
  const textureBlobsRef = useRef<Blob[]>([]);
  if (textureBlobsRef.current.length !== nextTextureBlobs.length
    || textureBlobsRef.current.some((blob, index) => blob !== nextTextureBlobs[index])) {
    textureBlobsRef.current = nextTextureBlobs;
  }
  const textureBlobs = textureBlobsRef.current;
  const textureUrls = useObjectUrls(textureBlobs);
  const previewTextureUrls = useMemo(
    () => Object.fromEntries(textureUrls.map((url, index) => [`layer${index}`, url])),
    [textureUrls],
  );
  const [model, setModel] = useState<{ blob: Blob; value: unknown } | null>(null);
  const [invalidModel, setInvalidModel] = useState<Blob | null>(null);

  useEffect(() => {
    const blob = modelAsset.data;
    if (!job.modelHash || !blob) return;
    let active = true;
    void blob
      .text()
      .then((text) => {
        const parsed: unknown = JSON.parse(text);
        const value = normalizeItemModel(parsed, "theatron:thumbnail");
        if (!value) throw new Error("Unsupported item model");
        if (active) setModel({ blob, value });
      })
      .catch(() => {
        if (active) setInvalidModel(blob);
      });
    return () => {
      active = false;
    };
  }, [job.modelHash, modelAsset.data]);

  const failed =
    textureAssets.some((asset) => asset.isError) ||
    (job.modelHash && modelAsset.isError) ||
    (invalidModel && invalidModel === modelAsset.data);
  useEffect(() => {
    if (failed) onComplete(job.key, null);
  }, [failed, job.key, onComplete]);

  const modelReady =
    !job.modelHash || (model !== null && model.blob === modelAsset.data);
  const snapshot = useCallback(
    (canvas: HTMLCanvasElement) => {
      const framed = frameOpaquePixels(canvas, 64, 3);
      framed?.toBlob((blob) => onComplete(job.key, blob), "image/png");
      if (!framed) onComplete(job.key, null);
    },
    [job.key, onComplete],
  );
  const fail = useCallback(() => onComplete(job.key, null), [job.key, onComplete]);
  useEffect(() => {
    const timeout = window.setTimeout(fail, 15_000);
    return () => window.clearTimeout(timeout);
  }, [fail]);

  if (textureUrls.some((url) => !url) || !modelReady || failed) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed left-0 top-0 size-16 opacity-0"
    >
      <ItemPreview
        textureUrls={previewTextureUrls}
        model={model?.value}
        onRendered={snapshot}
        onRenderFailed={fail}
        className="size-16"
      />
    </div>
  );
}

/** Crops camera whitespace, then fits visible pixels into compact Minecraft-style icon bounds. */
function frameOpaquePixels(
  source: HTMLCanvasElement,
  size: number,
  padding: number,
): HTMLCanvasElement | null {
  const context = source.getContext("2d");
  if (!context) return null;
  const pixels = context.getImageData(0, 0, source.width, source.height).data;
  let left = source.width;
  let top = source.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if ((pixels[(y * source.width + x) * 4 + 3] ?? 0) < 8) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left || bottom < top) return null;
  const width = right - left + 1;
  const height = bottom - top + 1;
  const available = size - padding * 2;
  const scale = Math.min(available / width, available / height);
  const outputWidth = Math.max(1, Math.round(width * scale));
  const outputHeight = Math.max(1, Math.round(height * scale));
  const output = document.createElement("canvas");
  output.width = size;
  output.height = size;
  const outputContext = output.getContext("2d");
  if (!outputContext) return null;
  outputContext.imageSmoothingEnabled = false;
  outputContext.drawImage(
    source,
    left,
    top,
    width,
    height,
    Math.round((size - outputWidth) / 2),
    Math.round((size - outputHeight) / 2),
    outputWidth,
    outputHeight,
  );
  return output;
}
