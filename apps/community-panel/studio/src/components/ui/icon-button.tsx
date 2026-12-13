"use client";

import type { ComponentProps, ReactNode } from "react";

import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** Side length of the square, on the control ladder: xs 28 · sm 36 · md 44 · lg 52. */
type IconButtonSize = "xs" | "sm" | "md" | "lg";

const BUTTON_SIZE = {
  xs: "icon-xs",
  sm: "icon-sm",
  md: "icon",
  lg: "icon-lg",
} as const;

type IconButtonProps = Omit<ComponentProps<typeof Button>, "size" | "variant" | "asChild" | "aria-label"> & {
  /** REQUIRED: an icon has no text, so this is the control's name for assistive tech AND its tooltip. */
  "aria-label": string;
  size?: IconButtonSize;
  variant?: "ghost" | "secondary" | "glass";
  /** Replaces the tooltip text (default: the `aria-label`); `false` for no tooltip. */
  tooltip?: ReactNode | false;
  children: ReactNode;
};

/**
 * A square button that holds one icon. It is `Button` at the `icon-*` sizes, so it lines up with a
 * text button, an input or a select of the same step, and it never exists without a name: the
 * type requires `aria-label`, and that label doubles as the tooltip sighted users get on hover
 * and focus.
 */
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
