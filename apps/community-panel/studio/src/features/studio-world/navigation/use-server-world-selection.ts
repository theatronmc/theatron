"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ServerWorldCatalogEntry } from "@apeyron-engineering/shared-types";
import type { WorldMapUrlState } from "@/features/authoring-kernel/public";
import type { WorldMapWorldAvailability } from "@/features/studio-world/navigation/use-world-map-navigation";

function legacySelectionKey(serverId: string): string {
  return `theatron:selected-world:${serverId}`;
}

export function preferredServerWorldKey(
  worlds: ServerWorldCatalogEntry[],
): string | null {
  return (
    worlds.find(
      (world) =>
        world.lifecycle === "LOADED" && world.mapAvailability === "LIVE",
    )?.worldKey ??
    worlds.find((world) => world.mapAvailability === "CACHED")?.worldKey ??
    worlds[0]?.worldKey ??
    null
  );
}

export function resolveServerWorldKey(
  worlds: ServerWorldCatalogEntry[],
  requestedWorldKey: string | null,
): string | null {
  return requestedWorldKey && worlds.some((world) => world.worldKey === requestedWorldKey)
    ? requestedWorldKey
    : preferredServerWorldKey(worlds);
}

/** Resolve world from the URL, with a one-time fallback to stored selection. */
export function useServerWorldSelection(
  serverId: string,
  worlds: ServerWorldCatalogEntry[] | null,
  canonicalState: WorldMapUrlState,
): WorldMapWorldAvailability | null {
  const readForServerRef = useRef<string | null>(null);
  const [legacyFallback, setLegacyFallback] = useState<{
    serverId: string;
    worldKey: string | null;
  } | null>(null);
  const worldKeys = useMemo(
    () => worlds?.map((world) => world.worldKey) ?? [],
    [worlds],
  );
  const preferredFallback = useMemo(
    () => worlds ? preferredServerWorldKey(worlds) : null,
    [worlds],
  );

  useEffect(() => {
    if (
      worlds === null ||
      readForServerRef.current === serverId
    ) return;
    readForServerRef.current = serverId;
    if (canonicalState.world !== null) {
      try { window.localStorage.removeItem(legacySelectionKey(serverId)); }
      catch { /* canonical URL remains authoritative */ }
      return;
    }
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(legacySelectionKey(serverId));
      window.localStorage.removeItem(legacySelectionKey(serverId));
    } catch { /* the canonical URL remains available without browser storage */ }
    setLegacyFallback({
      serverId,
      worldKey: stored && worldKeys.includes(stored) ? stored : preferredFallback,
    });
  }, [canonicalState.world, preferredFallback, serverId, worldKeys, worlds]);

  if (worlds === null) return null;
  if (canonicalState.world === null && legacyFallback?.serverId !== serverId)
    return null;
  return {
    worldKeys,
    fallbackWorld:
      canonicalState.world === null
        ? legacyFallback?.worldKey ?? preferredFallback
        : preferredFallback,
  };
}
