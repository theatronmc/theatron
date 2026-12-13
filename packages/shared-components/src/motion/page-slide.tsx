"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils";
import { motionMs } from "./motion-ms";

/**
 * Slides between two pages of a flow (step 1 and step 2, a form and its confirmation). Change
 * `pageKey` to switch: the outgoing page stays mounted and `aria-hidden` while it exits, the
 * incoming one arrives from the other side. `direction` 1 moves forward (new page from the right),
 * -1 backward. The first render is static. Both pages share one grid cell, so the container sizes
 * to the taller one and needs no fixed height.
 */
export function PageSlide({
  pageKey,
  direction = 1,
  children,
  className,
}: {
  pageKey: string | number;
  direction?: 1 | -1;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shownKey, setShownKey] = useState(pageKey);
  const [exiting, setExiting] = useState<{ key: string | number; node: ReactNode } | null>(null);
  const [entered, setEntered] = useState(true);
  const lastChildren = useRef(children);

  useEffect(() => {
    lastChildren.current = children;
  });

  if (pageKey !== shownKey) {
    setShownKey(pageKey);
    setExiting({ key: shownKey, node: lastChildren.current });
    setEntered(false);
  }

  // The incoming page mounts at its start position; reflow, then mark it current so it transitions in.
  useLayoutEffect(() => {
    if (entered) return;
    void ref.current?.offsetWidth;
    setEntered(true);
  }, [entered]);

  useEffect(() => {
    if (!exiting) return;
    const id = setTimeout(
      () => setExiting(null),
      Math.max(motionMs("--page-slide-dur", 250), motionMs("--page-fade-dur", 250)) + 40,
    );
    return () => clearTimeout(id);
  }, [exiting]);

  return (
    <div
      ref={ref}
      className={cn("t-page-slide", className)}
      data-page={pageKey}
      data-direction={direction}
    >
      {exiting && (
        <div key={exiting.key} className="t-page" data-state="exit" aria-hidden inert>
          {exiting.node}
        </div>
      )}
      <div key={pageKey} className="t-page" data-state={entered ? "current" : "enter"}>
        {children}
      </div>
    </div>
  );
}
