import { cn } from "./utils";

const ARTWORK_SCALE = 2.2;

export function BrandMark({ className, src, size = 40 }: Readonly<{ src: string; className?: string; size?: number }>) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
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
