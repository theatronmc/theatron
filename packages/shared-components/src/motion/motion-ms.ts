"use client";

import { useSyncExternalStore } from "react";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_QUERY).matches === true;
}

function subscribe(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
}

/** A motion token in milliseconds, read from the computed `:root` value; 0 under reduced motion. `fallback` covers SSR and an undefined token. */
export function motionMs(token: string, fallback: number): number {
  if (typeof window === "undefined" || typeof getComputedStyle !== "function") return fallback;
  if (prefersReducedMotion()) return 0;
  // DOM shims without computed styles (the linkedom test environment) fall back like SSR.
  const raw = getComputedStyle(document.documentElement).getPropertyValue?.(token)?.trim();
  if (!raw) return fallback;
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return fallback;
  if (raw.endsWith("ms")) return value;
  return raw.endsWith("s") ? value * 1000 : value;
}
