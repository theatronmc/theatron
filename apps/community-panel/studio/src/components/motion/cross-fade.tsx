"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Presence } from "@apeyron-engineering/shared-components/motion";

/**
 * Swaps a screen's main content when `contentKey` changes (another NPC, another Flow page, another
 * quest, the server gate's loading / connect / offline / route states): the new content fades in
 * instead of snapping. The old content is replaced at once, as it
 * was with a bare `key`, so state still resets per key. The first render does not fade.
 * `className` styles the wrapper, which must keep the layout the content had (e.g. `flex min-w-0 flex-1`).
 */
export function CrossFade({
  contentKey,
  className,
  children,
}: Readonly<{
  contentKey: string | number;
  className?: string;
  children: ReactNode;
}>) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  return (
    <Presence key={contentKey} show enter="fade" initial={mounted.current} className={className}>
      {children}
    </Presence>
  );
}
