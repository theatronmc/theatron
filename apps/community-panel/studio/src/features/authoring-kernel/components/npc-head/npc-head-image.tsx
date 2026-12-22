import type { NpcHeadImageValue } from "./npc-head-source";

// The bucket omits Vary: Origin. A non-CORS cache entry would break skin previews.
const CROSS_ORIGIN = "anonymous";

export function NpcHeadImage({
  image,
  x,
  y,
  size,
}: Readonly<{ image: NpcHeadImageValue; x: number; y: number; size: number }>) {
  if (!image.skinAtlas) {
    return (
      <image
        href={image.url}
        crossOrigin={CROSS_ORIGIN}
        x={x}
        y={y}
        width={size}
        height={size}
        preserveAspectRatio="none"
        style={{ imageRendering: "pixelated" }}
      />
    );
  }

  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox="8 8 8 8"
      overflow="hidden"
      style={{ imageRendering: "pixelated" }}
    >
      <image
        href={image.url}
        crossOrigin={CROSS_ORIGIN}
        x="0"
        y="0"
        width="64"
        height="64"
        preserveAspectRatio="none"
      />
      <image
        href={image.url}
        crossOrigin={CROSS_ORIGIN}
        x="-32"
        y="0"
        width="64"
        height="64"
        preserveAspectRatio="none"
      />
    </svg>
  );
}

/** An HTML-sized avatar that crops a preset atlas exactly like the SVG map marker. */
export function NpcHeadAvatar({
  image,
  alt,
  size,
  className,
}: Readonly<{
  image: NpcHeadImageValue;
  alt: string;
  size: number;
  className?: string;
}>) {
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      className={className}
      style={{ imageRendering: "pixelated" }}
    >
      <NpcHeadImage image={image} x={0} y={0} size={size} />
    </svg>
  );
}
