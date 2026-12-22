import type { WorldMap } from "@/features/authoring-kernel/world-model/domain/model";
import type { NpcProfileCatalogSnapshot } from "@/features/studio-world/npc-profile/codec/npc-profile-projection";

export interface NpcProfileSessionAdapter {
  load(): Promise<NpcProfileCatalogSnapshot>;
  save(map: WorldMap, baseline: NpcProfileCatalogSnapshot): Promise<NpcProfileCatalogSnapshot>;
}
export type NpcProfileLifecycle = "initial" | "clean" | "dirty" | "saving" | "conflicted" | "load-error" | "save-error";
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
  const listeners = new Set<() => void>();
  let state: NpcProfileSessionState = {
    scopeKey: input.scopeKey,
    snapshot: null,
    map: null,
    roster: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  };
  const emit = () => listeners.forEach((listener) => listener());
  const set = (patch: Partial<NpcProfileSessionState>) => {
    state = { ...state, ...patch };
    emit();
  };
  const replace = (snapshot: NpcProfileCatalogSnapshot, scopeKey = state.scopeKey) =>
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
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      try {
        replace(await input.adapter.load());
      } catch (error) {
        set({ lifecycle: "load-error" });
        throw error;
      }
    },
    acceptRemote(snapshot, scopeKey = state.scopeKey) {
      if (
        scopeKey === state.scopeKey &&
        state.lifecycle !== "load-error" &&
        state.snapshot?.revision === snapshot.revision
      )
        return;
      if (
        scopeKey !== state.scopeKey ||
        state.lifecycle === "initial" ||
        state.lifecycle === "clean" ||
        state.lifecycle === "load-error"
      )
        replace(snapshot, scopeKey);
      else set({ roster: snapshot.roster });
    },
    refreshCatalog(roster) {
      set({ roster: structuredClone(roster) });
    },
    update(update) {
      if (!state.map || state.saving || state.lifecycle === "conflicted") return;
      const map = typeof update === "function" ? update(state.map) : update;
      const dirty = JSON.stringify(map) !== JSON.stringify(state.snapshot?.map);
      set({ map, dirty, lifecycle: dirty ? "dirty" : "clean" });
    },
    async save() {
      if (!state.map || !state.snapshot || state.saving) return;
      const draft = structuredClone(state.map);
      set({ saving: true, lifecycle: "saving" });
      try {
        replace(await input.adapter.save(draft, state.snapshot));
      } catch (error) {
        const status =
          typeof error === "object" && error && "status" in error ? (error as { status?: unknown }).status : null;
        set({ saving: false, dirty: true, lifecycle: status === 409 ? "conflicted" : "save-error" });
        throw error;
      }
    },
    async reload() {
      replace(await input.adapter.load());
    },
  };
}
