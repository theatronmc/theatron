"use client";

import { createContext, useContext, useMemo, useState, type PropsWithChildren } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { NpcPosition, PlayerPosition } from "@apeyron-engineering/shared-types";

type WorldMapLivePresenceState = {
  players: PlayerPosition[];
  npcs: NpcPosition[];
};

export type WorldMapLivePresenceStore = StoreApi<WorldMapLivePresenceState>;

const EMPTY_LIVE_PRESENCE_STORE = createStore<WorldMapLivePresenceState>(() => ({
  players: [],
  npcs: [],
}));
const WorldMapLivePresenceContext = createContext<WorldMapLivePresenceStore>(EMPTY_LIVE_PRESENCE_STORE);

export function WorldMapLivePresenceProvider({ children }: Readonly<PropsWithChildren>) {
  const [store] = useState(() => createStore<WorldMapLivePresenceState>(() => ({ players: [], npcs: [] })));
  return <WorldMapLivePresenceContext.Provider value={store}>{children}</WorldMapLivePresenceContext.Provider>;
}

export function useWorldMapLivePresenceStore(): WorldMapLivePresenceStore {
  return useContext(WorldMapLivePresenceContext);
}

export function useWorldMapLivePresence<T>(selector: (state: WorldMapLivePresenceState) => T): T {
  return useStore(useWorldMapLivePresenceStore(), selector);
}

export function useWorldMapLiveEntities(selectedWorldKey: string | null): {
  players: PlayerPosition[];
  npcs: NpcPosition[];
} {
  const storedPlayers = useWorldMapLivePresence((state) => state.players);
  const storedNpcs = useWorldMapLivePresence((state) => state.npcs);
  const players = useMemo(
    () => storedPlayers.filter((player) => !selectedWorldKey || player.world === selectedWorldKey),
    [storedPlayers, selectedWorldKey],
  );
  const npcs = useMemo(
    () => storedNpcs.filter((npc) => !selectedWorldKey || npc.world === selectedWorldKey),
    [storedNpcs, selectedWorldKey],
  );
  return { players, npcs };
}
