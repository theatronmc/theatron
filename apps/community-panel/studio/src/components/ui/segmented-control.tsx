"use client";

import { SegmentedControl as SharedSegmentedControl } from "@apeyron-engineering/shared-components/segmented-control";
import { useSound } from "@apeyron-engineering/shared-components/sound-provider";

export type { SegmentedOption } from "@apeyron-engineering/shared-components/segmented-control";

// Sound belongs to the web shell; the skin and the keyboard model belong to the shared primitive.
export function SegmentedControl<T extends string>({
  onValueChange,
  onItemPointerEnter,
  ...props
}: Readonly<React.ComponentProps<typeof SharedSegmentedControl<T>>>) {
  const { play } = useSound();
  return (
    <SharedSegmentedControl
      {...props}
      onItemPointerEnter={() => {
        play("hover");
        onItemPointerEnter?.();
      }}
      onValueChange={(next) => {
        play("click");
        onValueChange(next);
      }}
    />
  );
}
