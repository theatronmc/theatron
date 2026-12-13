import { useEffect, useState } from "react";

const MC_TEXTURES =
  "https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@26.3/assets/minecraft/textures";

export function ItemTextureImage({
  itemKey,
  x,
  y,
  size,
}: {
  itemKey: string;
  x: number;
  y: number;
  size: number;
}) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => setHidden(false), [itemKey]);
  if (hidden) return null;
  const bare = itemKey.includes(":")
    ? itemKey.slice(itemKey.indexOf(":") + 1)
    : itemKey;
  return (
    <image
      href={`${MC_TEXTURES}/item/${bare}.png`}
      x={x}
      y={y}
      width={size}
      height={size}
      preserveAspectRatio="xMidYMid meet"
      style={{ imageRendering: "pixelated" }}
      onError={() => setHidden(true)}
    />
  );
}
