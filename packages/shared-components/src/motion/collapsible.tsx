"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

/**
 * A panel that grows and shrinks in height with `grid-template-rows` 0fr to 1fr, so it needs no
 * measuring and takes content of any size. Use it for disclosures, FAQs and "show more" bodies; the
 * trigger lives outside and owns `open` and `aria-expanded` / `aria-controls` (pass `id`).
 *
 * Padding goes on `innerClassName` (a box inside the clipping inner), never on `className`: padding
 * near the 0fr track leaves a strip of height and the panel never fully closes. The content stays mounted but `inert` and
 * `aria-hidden` while closed. `lazy` mounts it only while open (and while closing, so the close
 * still animates) — for a body whose children fetch or poll, so a closed section costs nothing.
 */
export function Collapsible({
  open,
  children,
  className,
  innerClassName,
  id,
  lazy = false,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  id?: string;
  lazy?: boolean;
}) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !lazy) return;
    const id = setTimeout(() => setMounted(false), motionMs("--acc-collapse", 400) + 40);
    return () => clearTimeout(id);
  }, [open, lazy]);
  return (
    <div
      id={id}
      className={cn("t-acc-panel", className)}
      data-open={open}
      inert={!open}
      aria-hidden={!open}
    >
      <div className="t-acc-panel-inner">
        <div className={innerClassName}>{!lazy || mounted ? children : null}</div>
      </div>
    </div>
  );
}

/** The header chevron for a `Collapsible`: flips vertically from "v" to "^" when `open`. */
export function CollapsibleChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <span className={cn("t-acc-chevron", className)} data-open={open} aria-hidden>
      <svg
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 6.5L8 10.5L12 6.5" />
      </svg>
    </span>
  );
}
