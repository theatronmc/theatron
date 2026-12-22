"use client";

import type { ComponentProps, ReactNode } from "react";

import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

type IconButtonSize = "xs" | "sm" | "md" | "lg";

const BUTTON_SIZE = {
  xs: "icon-xs",
  sm: "icon-sm",
  md: "icon",
  lg: "icon-lg",
} as const;

type IconButtonProps = Omit<ComponentProps<typeof Button>, "size" | "variant" | "asChild" | "aria-label"> & {
  "aria-label": string;
  size?: IconButtonSize;
  variant?: "ghost" | "secondary" | "glass";
  tooltip?: ReactNode | false;
  children: ReactNode;
};

function IconButton({ size = "md", variant = "ghost", tooltip, children, ...props }: IconButtonProps) {
  const button = (
    <Button {...props} type={props.type ?? "button"} variant={variant} size={BUTTON_SIZE[size]}>
      {children}
    </Button>
  );
  const content = tooltip === undefined ? props["aria-label"] : tooltip;
  if (content === false || content === null) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{content}</TooltipContent>
    </Tooltip>
  );
}

export { IconButton, type IconButtonProps, type IconButtonSize };
