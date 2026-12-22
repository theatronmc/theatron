"use client";

import { useEffect, useState } from "react";

export function scheduleDelayed(callback: () => void, delayMs: number): () => void {
  const timeout = setTimeout(callback, delayMs);
  return () => clearTimeout(timeout);
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => scheduleDelayed(() => setDebounced(value), delayMs), [delayMs, value]);
  return debounced;
}

/** @public */
export function useDebouncedSearch(search: string, onSearchChange: (value: string) => void) {
  const [typed, setTyped] = useState(search);
  const debounced = useDebouncedValue(typed, 300);
  useEffect(() => {
    if (debounced !== search) onSearchChange(debounced);
  }, [debounced, onSearchChange, search]);
  return [typed, setTyped] as const;
}
