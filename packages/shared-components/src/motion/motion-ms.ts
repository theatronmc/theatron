"use client";

import { useSyncExternalStore } from "react";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Whether the OS asks for reduced motion. The CSS clamp in `styles.css` already covers every CSS
 * transition and keyframe; this is for the time that lives in JavaScript — a cleanup `setTimeout`
 * after an exit animation, a React Flow `setViewport({ duration })`, a rAF tween.
 */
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

/**
 * A motion token as milliseconds for JavaScript, read from the computed `:root` value so JS timing
 * stays in sync with the CSS scale. Returns 0 under reduced motion — the same promise the CSS clamp
 * makes. `fallback` covers SSR and a token that is not defined.
 *
 *   setTimeout(unmount, motionMs("--duration-quick", 150));
 *   instance.setViewport(v, { duration: motionMs("--duration-fast", 250) });
 */
export function motionMs(token: string, fallback: number): number {
  if (typeof window === "undefined" || typeof getComputedStyle !== "function") return fallback;
  if (prefersReducedMotion()) return 0;
  // DOM shims without computed styles (the linkedom test environment) fall back like SSR.
  const raw = getComputedStyle(document.documentElement).getPropertyValue?.(token)?.trim();
  if (!raw) return fallback;
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return fallback;
  return raw.endsWith("ms") ? value : raw.endsWith("s") ? value * 1000 : value;
}
