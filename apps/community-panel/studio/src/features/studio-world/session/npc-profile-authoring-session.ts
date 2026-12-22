import {
  createAuthoringSessionStore,
  failedSavePatch,
  loadAuthoringSession,
  remoteReplacesDraft,
  type AuthoringLifecycle,
} from "@/lib/authoring-session";
import type { WorldMap } from "@/features/authoring-kernel/public";
import type { NpcProfileCatalogSnapshot } from "@/features/studio-world/codec/npc-profile-projection";

export interface NpcProfileSessionAdapter {
  load(): Promise<NpcProfileCatalogSnapshot>;
  save(map: WorldMap, baseline: NpcProfileCatalogSnapshot): Promise<NpcProfileCatalogSnapshot>;
}
export type NpcProfileLifecycle = AuthoringLifecycle;
export interface NpcProfileSessionState {
  scopeKey: string;
  snapshot: NpcProfileCatalogSnapshot | null;
  map: WorldMap | null;
  roster: NpcProfileCatalogSnapshot["roster"];
  lifecycle: NpcProfileLifecycle;
  dirty: boolean;
  saving: boolean;
}
export interface NpcProfileAuthoringSession {
  getState(): NpcProfileSessionState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  acceptRemote(snapshot: NpcProfileCatalogSnapshot, scopeKey?: string): void;
  refreshCatalog(roster: NpcProfileCatalogSnapshot["roster"]): void;
  update(update: WorldMap | ((map: WorldMap) => WorldMap)): void;
  save(): Promise<void>;
  reload(): Promise<void>;
}

export function createNpcProfileAuthoringSession(input: {
  scopeKey: string;
  adapter: NpcProfileSessionAdapter;
}): NpcProfileAuthoringSession {
  const store = createAuthoringSessionStore<NpcProfileSessionState>({
    scopeKey: input.scopeKey,
    snapshot: null,
    map: null,
    roster: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  });
  const { getState, set, subscribe } = store;
  const replace = (snapshot: NpcProfileCatalogSnapshot, scopeKey = getState().scopeKey) =>
    set({
      scopeKey,
      snapshot,
      map: structuredClone(snapshot.map),
      roster: snapshot.roster,
      lifecycle: "clean",
      dirty: false,
      saving: false,
    });
  return {
    getState,
    subscribe,
    load: () => loadAuthoringSession(store, async () => replace(await input.adapter.load())),
    acceptRemote(snapshot, scopeKey = getState().scopeKey) {
      const state = getState();
      if (
        scopeKey === state.scopeKey &&
        state.lifecycle !== "load-error" &&
        state.snapshot?.revision === snapshot.revision
      )
        return;
      if (remoteReplacesDraft(state, scopeKey)) replace(snapshot, scopeKey);
      else set({ roster: snapshot.roster });
    },
    refreshCatalog(roster) {
      set({ roster: structuredClone(roster) });
    },
    update(update) {
      const state = getState();
      if (!state.map || state.saving || state.lifecycle === "conflicted") return;
      const map = typeof update === "function" ? update(state.map) : update;
      const dirty = JSON.stringify(map) !== JSON.stringify(state.snapshot?.map);
      set({ map, dirty, lifecycle: dirty ? "dirty" : "clean" });
    },
    async save() {
      const state = getState();
      if (!state.map || !state.snapshot || state.saving) return;
      const draft = structuredClone(state.map);
      set({ saving: true, lifecycle: "saving" });
      try {
        replace(await input.adapter.save(draft, state.snapshot));
      } catch (error) {
        set(failedSavePatch(error));
        throw error;
      }
    },
    async reload() {
      replace(await input.adapter.load());
    },
  };
}
