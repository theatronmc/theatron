"use client";

import { useSyncExternalStore } from "react";
import { useResponsiveOpen } from "@/hooks/use-responsive-open";

const BESIDE_SHELF = "(min-width: 64rem)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(BESIDE_SHELF);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useShelfFilterPanel() {
  const wide = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(BESIDE_SHELF).matches,
    () => false,
  );
  const { open, wideOpen, narrowOpen, setOpen } = useResponsiveOpen(wide);
  return { open, wideOpen, narrowOpen, toggle: () => setOpen((current) => !current) };
}
