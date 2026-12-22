"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/utils";
import { storeAssetUrl } from "../asset-url";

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
    <img
      src={storeAssetUrl(address)}
      alt={alt}
      draggable={false}
      onError={() => setFailed(true)}
      className={cn("max-h-full max-w-full object-contain", pixelated && "[image-rendering:pixelated]", className)}
    />
  );
}
