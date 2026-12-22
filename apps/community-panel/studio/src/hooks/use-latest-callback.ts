"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

// Next's bundled React has no `useEffectEvent`, so this stands in for it: a stable function that
// always calls the callback from the latest committed render.
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
