"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";

export function IconSwap({
  swapKey,
  children,
  className,
}: Readonly<{
  swapKey: string;
  children: ReactNode;
  className?: string;
}>) {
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
