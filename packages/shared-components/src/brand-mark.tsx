import { cn } from "./utils";

/**
 * THE THEATRON MARK — a voxel character hanging by strings from a marionette bar.
 *
 * The mark is the product's whole thesis in one glyph: someone above, holding the strings of
 * a blocky world below. The BAR matters as much as the figure, so the mark is never cropped to
 * a square avatar.
 *
 * ## A proper transparent asset now — the blend hack is gone
 *
 * The artwork is white on a TRANSPARENT background (95% of its pixels are fully clear). An
 * earlier version was supplied white-on-opaque-black and needed `mix-blend-mode: screen` to
 * drop the black field onto the dark rail; that is no longer necessary and has been removed.
 * White-on-transparent sits correctly on any dark surface with no compositing tricks — which
 * also means, unlike the blend version, it would survive a light surface too.
 *
 * ## Why it is scaled up inside its box
 *
 * The figure occupies roughly 40% of the artwork's 2000px square; the rest is transparent
 * margin. Left alone, a 34px mark would draw a ~14px character. `ARTWORK_SCALE` enlarges it to
 * fill the box; the transparent overflow is invisible, so nothing needs clipping. The wrapper
 * still constrains LAYOUT to `size`, which keeps the rail's rhythm.
 *
 * Plain `<img>` and not `next/image`: it renders at a fixed handful of sizes and the
 * optimizer's srcset machinery buys nothing on a mark.
 */
const ARTWORK_SCALE = 2.2;

export function BrandMark({
  className,
  src,
  size = 40,
}: {
  src: string;
  className?: string;
  /** The layout box the mark occupies. The artwork is square. */
  size?: number;
}) {
  return (
    <span
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        className="absolute top-1/2 left-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 object-contain select-none"
        style={{ width: size * ARTWORK_SCALE, height: size * ARTWORK_SCALE }}
      />
    </span>
  );
}
