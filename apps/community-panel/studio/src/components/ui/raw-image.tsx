import Image, { type ImageProps } from "next/image";
import type { Ref } from "react";

type RawImageProps = Omit<ImageProps, "unoptimized" | "width" | "height" | "fill"> & {
  width?: number;
  height?: number;
  ref?: Ref<HTMLImageElement>;
};

/**
 * An image the optimizer must not touch: a blob or data URL, an address that needs the session, or
 * pixel art that resampling would blur. `width` and `height` only give the aspect ratio until the
 * image loads; the class sets the size.
 */
export function RawImage({ width = 64, height = 64, loading = "eager", ...props }: RawImageProps) {
  return <Image unoptimized loading={loading} width={width} height={height} {...props} />;
}
