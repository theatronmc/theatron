import type { ComponentProps } from "react";
import { theatronMark as brandMarkAsset } from "@/components/ui/assets";
import { SharedBrandMark } from "@/components/ui/shared-brand-mark";
export function BrandMark(props: Readonly<Omit<ComponentProps<typeof SharedBrandMark>, "src">>) {
  return <SharedBrandMark {...props} src={brandMarkAsset.src} />;
}
