"use client";

import { useRef } from "react";

/** A ref that holds `value` from the latest render, for a callback that outlives it. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
