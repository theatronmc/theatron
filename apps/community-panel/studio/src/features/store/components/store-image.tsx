"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/utils";
import { storeAssetUrl } from "@/features/store/utils/asset-url";

/** A store image, whole and never cropped; `fallback` stands in when it does not load. */
export function StoreImage({
  address,
  alt = "",
  fallback,
  pixelated,
  className,
}: {
  address: string;
  alt?: string;
  fallback: ReactNode;
  /** Minecraft art keeps its pixels hard when scaled up. */
  pixelated?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  return (
    <RawImage
      src={storeAssetUrl(address)}
      alt={alt}
      draggable={false}
      onError={() => setFailed(true)}
      className={cn(
        "h-auto w-auto max-h-full max-w-full object-contain",
        pixelated && "[image-rendering:pixelated]",
        className,
      )}
    />
  );
}
