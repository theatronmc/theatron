import Image, { type ImageProps } from "next/image";
import type { Ref } from "react";

type RawImageProps = Omit<ImageProps, "unoptimized" | "width" | "height" | "fill"> & {
  width?: number;
  height?: number;
  ref?: Ref<HTMLImageElement>;
};

export function RawImage({ width = 64, height = 64, loading = "eager", ...props }: RawImageProps) {
  return <Image unoptimized loading={loading} width={width} height={height} {...props} />;
}
