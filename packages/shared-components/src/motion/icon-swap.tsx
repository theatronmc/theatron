"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";

/**
 * Cross-fades two icons in the same slot (hamburger and close, play and pause, sun and moon) with
 * blur and scale. Change `swapKey` to swap; the previous icon stays mounted in the other slot while
 * it fades out, hidden from assistive technology. Pass the current icon as `children`.
 */
export function IconSwap({
  swapKey,
  children,
  className,
}: {
  swapKey: string;
  children: ReactNode;
  className?: string;
}) {
  const [state, setState] = useState<{ key: string; active: 0 | 1; held: ReactNode }>({
    key: swapKey,
    active: 0,
    held: null,
  });
  const lastChildren = useRef(children);

  useEffect(() => {
    lastChildren.current = children;
  });

  if (swapKey !== state.key) {
    setState({ key: swapKey, active: state.active === 0 ? 1 : 0, held: lastChildren.current });
  }

  const slot = (index: 0 | 1) => (state.active === index ? children : state.held);

  return (
    <span className={cn("t-icon-swap", className)} data-state={state.active === 0 ? "a" : "b"}>
      <span className="t-icon" data-icon="a" aria-hidden={state.active !== 0 || undefined}>
        {slot(0)}
      </span>
      <span className="t-icon" data-icon="b" aria-hidden={state.active !== 1 || undefined}>
        {slot(1)}
      </span>
    </span>
  );
}
