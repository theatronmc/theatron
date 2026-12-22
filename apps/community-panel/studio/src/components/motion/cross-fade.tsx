"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Presence } from "@apeyron-engineering/shared-components/motion";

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
