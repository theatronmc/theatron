"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../utils";

export interface SuccessCheckProps {
  /** Plays once on mount when true; a change from false to true replays. */
  play?: boolean;
  /** Width and height in px of the 48-unit icon. */
  size?: number;
  className?: string;
}

/**
 * The confirmation moment — payment processed, file uploaded, form saved: the checkmark fades in,
 * rotates upright, settles with a Y-bob and draws its stroke, all in parallel. Appear only: to
 * hide it, unmount it or turn `play` off (it snaps back to invisible). Decorative and
 * `aria-hidden`; the status text beside it is what assistive tech reads. Colour is
 * `currentColor`.
 *
 * Until the effect runs (server render, first paint) the check is invisible, as in the snippet.
 * Under reduced motion CSS shows it at once.
 */
export function SuccessCheck({ play = true, size = 48, className }: SuccessCheckProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<"out" | "in">("out");

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!play) {
      setState("out");
      return;
    }
    const path = el.querySelector("path");
    // A DOM without SVG geometry (a test's) keeps the CSS fallback length.
    if (path && typeof path.getTotalLength === "function")
      el.style.setProperty("--check-path-len", String(Math.ceil(path.getTotalLength()) + 1));
    // Reset, reflow, then play, so a replay restarts the keyframes from offset 0.
    el.setAttribute("data-state", "out");
    void el.offsetWidth;
    el.setAttribute("data-state", "in");
    setState("in");
  }, [play]);

  return (
    <span ref={ref} className={cn("t-success-check", className)} data-state={state} aria-hidden="true">
      <svg viewBox="0 0 48 48" width={size} height={size} fill="none">
        <path
          d="M13 25.5L21 33.5L35 16"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
