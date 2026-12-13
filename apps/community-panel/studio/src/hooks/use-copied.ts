"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A "just copied" flag that clears itself after `ms`; call `flash()` once the clipboard write succeeded. */
export function useCopied(ms = 2000) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = useCallback(() => {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), ms);
  }, [ms]);
  return [copied, flash] as const;
}
