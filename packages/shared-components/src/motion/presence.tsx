"use client";

import { useEffect, useRef, useState, type ComponentProps, type ElementType, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

/**
 * Mounts its children with an enter animation and, when `show` turns false, keeps the LAST children
 * mounted while an exit plays, then unmounts. The replacement for `{cond && <X />}` when the thing
 * should appear and leave instead of popping.
 *
 * `enter="rise"` (default) fades in while rising `--distance-base`; `"fade"` is opacity only. The
 * exit is always a quick fade. `initial={false}` skips the enter animation when it mounts already
 * shown. Unmount waits for `animationend`, with a `motionMs` timer as the fallback (and the only
 * path under reduced motion, where no animation runs).
 */
export function Presence({
  show,
  children,
  className,
  as = "div",
  enter = "rise",
  initial = true,
}: {
  show: boolean;
  children: ReactNode;
  className?: string;
  as?: ElementType;
  enter?: "rise" | "fade";
  initial?: boolean;
}) {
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
