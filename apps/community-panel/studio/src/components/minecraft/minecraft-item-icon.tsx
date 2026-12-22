"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useEffect, useState } from "react";
import { Box } from "lucide-react";
import { ItemThumbnail } from "@/components/item-display/item-thumbnail";
import { cn } from "@/components/ui/utils";

const ASSETS = "https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@26.3/assets/minecraft/textures";

const GALLERY = "https://mcitemgallery.com/images-v2/1.21.1";

function bare(itemKey: string): string {
  return itemKey.includes(":") ? itemKey.slice(itemKey.indexOf(":") + 1) : itemKey;
}

export function MinecraftItemIcon({
  itemKey,
  textureHash,
  textureHashes,
  modelHash,
  fallbackItemKey,
  className,
}: Readonly<{
  itemKey: string;
  textureHash?: string | null;
  textureHashes?: string[];
  modelHash?: string | null;
  fallbackItemKey?: string;
  className?: string;
}>) {
  if (textureHash) {
    return (
      <ItemThumbnail
        textureHash={textureHash}
        textureHashes={textureHashes}
        modelHash={modelHash}
        className={className}
      />
    );
  }
  if (itemKey.includes(":") && !itemKey.startsWith("minecraft:")) {
    return <Box className={cn("text-muted-foreground/60", className)} aria-hidden />;
  }
  return <MinecraftItemIconImage itemKey={itemKey} fallbackItemKey={fallbackItemKey} className={className} />;
}

function MinecraftItemIconImage({
  itemKey,
  fallbackItemKey,
  className,
}: Readonly<{
  itemKey: string;
  fallbackItemKey?: string;
  className?: string;
}>) {
  const key = bare(fallbackItemKey ?? itemKey);
  const sources = [`${ASSETS}/item/${key}.png`, `${GALLERY}/${key}.png`, `${ASSETS}/block/${key}.png`];

  const [attempt, setAttempt] = useState(0);

  useEffect(() => setAttempt(0), [itemKey, fallbackItemKey]);

  const source = sources[attempt];
  if (!source) {
    return <Box className={cn("text-muted-foreground/60", className)} aria-hidden />;
  }

  return (
    <RawImage
      key={source}
      src={source}
      alt=""
      loading="lazy"
      onError={() => setAttempt((a) => a + 1)}
      className={cn("object-contain", className)}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
