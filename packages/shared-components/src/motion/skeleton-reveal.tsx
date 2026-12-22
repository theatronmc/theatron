"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

type Phase = "loading" | "revealing" | "done";

/**
 * A placeholder that gives way to the real content: skeleton and content share one grid cell, so
 * the swap is layout-free, and when `loading` turns false they cross-fade with a matching
 * cross-blur. Children are NOT rendered while loading (they usually need the data). Mounting
 * already loaded shows the content straight away, with no animation. The skeleton pulses while it
 * waits (put the bars on its direct children) and is hidden from assistive technology; the wrapper
 * carries `aria-busy`.
 */
export function SkeletonReveal({
  loading,
  skeleton,
  children,
  className,
}: {
  loading: boolean;
  skeleton: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(loading ? "loading" : "done");
  const [revealed, setRevealed] = useState(false);
  const [wasLoading, setWasLoading] = useState(loading);

  if (loading !== wasLoading) {
    setWasLoading(loading);
    setPhase(loading ? "loading" : "revealing");
    setRevealed(false);
  }

  // The content mounts hidden; reflow, then add .is-revealed so both layers transition.
  useLayoutEffect(() => {
    if (phase !== "revealing" || revealed) return;
    ref.current?.getBoundingClientRect();
    setRevealed(true);
  }, [phase, revealed]);

  useEffect(() => {
    if (phase !== "revealing") return;
    const id = setTimeout(() => setPhase("done"), motionMs("--reveal-dur", 400) + 40);
    return () => clearTimeout(id);
  }, [phase]);

  return (
    <div
      ref={ref}
      className={cn("t-skel", (phase === "done" || revealed) && "is-revealed", className)}
      data-state={phase === "loading" ? "loading" : "loaded"}
      aria-busy={phase === "loading" || undefined}
    >
      {phase !== "done" && (
        <div className="t-skel-skeleton is-pulsing" aria-hidden>
          {skeleton}
        </div>
      )}
      {phase !== "loading" && <div className="t-skel-content">{children}</div>}
    </div>
  );
}
