"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/utils";
import { storeAssetUrl } from "@/lib/store-asset-url";

export function StoreImage({
  address,
  alt = "",
  fallback,
  pixelated,
  className,
}: Readonly<{
  address: string;
  alt?: string;
  fallback: ReactNode;
  pixelated?: boolean;
  className?: string;
}>) {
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
