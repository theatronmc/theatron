"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Presence, motionMs } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";

/** Keep the last selection mounted and inert during close. Change `contentKey` to cross-fade selections. */
export function InspectorReveal({
  open,
  contentKey,
  width = "28rem",
  maxWidth = "calc(100vw - 1rem)",
  className,
  children,
}: Readonly<{
  open: boolean;
  contentKey?: string | number | null;
  width?: string;
  maxWidth?: string;
  className?: string;
  children: ReactNode;
}>) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  const lastChildren = useRef(children);
  const lastKey = useRef(contentKey);
  const settled = useRef(false);

  useEffect(() => {
    if (open) {
      lastChildren.current = children;
      lastKey.current = contentKey;
    }
  });

  // Measure the closed wrapper before opening it so the width transition runs.
  const wrapper = useRef<HTMLDivElement>(null);
  if (open && !mounted) setMounted(true);
  useLayoutEffect(() => {
    if (!open) return;
    wrapper.current?.getBoundingClientRect();
    setShown(true);
  }, [open]);

  useEffect(() => {
    settled.current = mounted;
  }, [mounted]);

  useEffect(() => {
    if (open) return;
    setShown(false);
    const id = setTimeout(() => setMounted(false), motionMs("--duration-fast", 250) + 40);
    return () => clearTimeout(id);
  }, [open]);

  if (!mounted) return null;

  const live = open && shown;
  return (
    <div
      ref={wrapper}
      aria-hidden={open ? undefined : true}
      inert={open ? undefined : true}
      className={cn(
        "shrink-0 overflow-hidden",
        "transition-[width,opacity] duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
        live ? "opacity-100" : "opacity-0",
        className,
      )}
      style={{ width: live ? width : 0, maxWidth }}
    >
      <div className="h-full" style={{ width, maxWidth }}>
        <Presence
          key={String(open ? contentKey : lastKey.current)}
          show
          enter="fade"
          initial={settled.current}
          className="h-full"
        >
          {open ? children : lastChildren.current}
        </Presence>
      </div>
    </div>
  );
}
