"use client";

import { useEffect, useRef, useState, type ComponentProps, type ElementType, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

export function Presence({
  show,
  children,
  className,
  as = "div",
  enter = "rise",
  initial = true,
}: Readonly<{
  show: boolean;
  children: ReactNode;
  className?: string;
  as?: ElementType;
  enter?: "rise" | "fade";
  initial?: boolean;
}>) {
  const Tag = as as ElementType<ComponentProps<"div">>;
  const [mounted, setMounted] = useState(show);
  const [skipEnter, setSkipEnter] = useState(!initial && show);
  const lastChildren = useRef(children);

  useEffect(() => {
    if (show) lastChildren.current = children;
  });

  useEffect(() => {
    if (show) {
      setMounted(true);
      return;
    }
    setSkipEnter(false);
    const id = setTimeout(() => setMounted(false), motionMs("--duration-quick", 150) + 40);
    return () => clearTimeout(id);
  }, [show]);

  if (!show && !mounted) return null;

  return (
    <Tag
      className={cn("t-presence", className)}
      data-state={show ? "open" : "closed"}
      data-enter={enter}
      data-skip={skipEnter && show ? "" : undefined}
      aria-hidden={show ? undefined : true}
      inert={show ? undefined : true}
      onAnimationEnd={(event) => {
        if (!show && event.target === event.currentTarget) setMounted(false);
      }}
    >
      {show ? children : lastChildren.current}
    </Tag>
  );
}
