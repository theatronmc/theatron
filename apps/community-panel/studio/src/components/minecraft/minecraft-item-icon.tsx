"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useEffect, useState } from "react";
import { Box } from "lucide-react";
import { ItemThumbnail } from "@/components/item-display/item-thumbnail";
import { cn } from "@/components/ui/utils";

/** The assets mirror, pinned to the Minecraft line the plugin targets — items (and the block fallback). */
const ASSETS = "https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@26.3/assets/minecraft/textures";

/**
 * Pre-rendered, transparent in-game icons keyed by id — the BLOCK source (and a net for any item the
 * mirror lacks). Pinned to the newest set the gallery publishes (`images-v2`); icons are stable
 * across minor versions, so one pin serves every server, and a miss falls through to the mirror.
 */
const GALLERY = "https://mcitemgallery.com/images-v2/1.21.1";

/** `minecraft:diamond_sword` and `diamond_sword` both resolve — the namespace is optional. */
function bare(itemKey: string): string {
  return itemKey.includes(":") ? itemKey.slice(itemKey.indexOf(":") + 1) : itemKey;
}

export function MinecraftItemIcon({
  itemKey,
  /** A tenant asset hash is fetched through the authenticated authoring boundary. */
  textureHash,
  textureHashes,
  /** Optional authored geometry rendered with its Minecraft GUI transform. */
  modelHash,
  /** Optional alias for vanilla icons. Custom identities never fall back to their carrier. */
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
  // A namespaced non-Minecraft key is a custom identity. Never silently render its vanilla
  // carrier: that makes a missing publication asset look like a valid custom preview.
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
  const sources = [
    // Items first, on our mirror — no third-party on the common path.
    `${ASSETS}/item/${key}.png`,
    // Blocks (and any item the mirror lacks) — the pre-rendered isometric gallery.
    `${GALLERY}/${key}.png`,
    // Last: full-cube blocks that DO have a flat texture, before the neutral glyph.
    `${ASSETS}/block/${key}.png`,
  ];

  const [attempt, setAttempt] = useState(0);

  // A new item is a fresh set of attempts, or a slot that just changed keeps showing the previous
  // item's exhausted-fallback state.
  useEffect(() => setAttempt(0), [itemKey, fallbackItemKey]);

  const source = sources[attempt];
  if (!source) {
    return <Box className={cn("text-muted-foreground/60", className)} aria-hidden />;
  }

  return (
    // These are CDN URLs, so the optimizer would need every host in `remotePatterns`. `onError` is
    // also the whole fallback mechanism here.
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
