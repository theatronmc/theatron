"use client";

import type { ComponentProps } from "react";
import { Button as SharedButton } from "@apeyron-engineering/shared-components/button";
import { useSound } from "@apeyron-engineering/shared-components/sound-provider";

// Sound belongs to the web shell; rendering and variants belong to the shared primitive.
function Button({
  onPointerEnter,
  ...props
}: ComponentProps<typeof SharedButton>) {
  const { play } = useSound();
  return (
    <SharedButton
      {...props}
      onPointerEnter={(event) => {
        play("hover");
        onPointerEnter?.(event);
      }}
    />
  );
}

export { Button };
export { buttonVariants } from "@apeyron-engineering/shared-components/button";
