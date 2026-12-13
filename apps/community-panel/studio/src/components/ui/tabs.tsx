"use client";
import type { ComponentProps } from "react";
import { TabsTrigger as SharedTabsTrigger } from "@apeyron-engineering/shared-components/tabs";
import { useSound } from "@apeyron-engineering/shared-components/sound-provider";
export {
  Tabs,
  TabsList,
  TabsContent,
} from "@apeyron-engineering/shared-components/tabs";
export function TabsTrigger({
  onPointerEnter,
  onClick,
  ...props
}: ComponentProps<typeof SharedTabsTrigger>) {
  const { play } = useSound();
  return (
    <SharedTabsTrigger
      {...props}
      onPointerEnter={(event) => {
        play("hover");
        onPointerEnter?.(event);
      }}
      onClick={(event) => {
        play("click");
        onClick?.(event);
      }}
    />
  );
}
