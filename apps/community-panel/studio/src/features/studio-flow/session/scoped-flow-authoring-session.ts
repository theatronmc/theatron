import {
  createAuthoringSessionStore,
  failedSavePatch,
  loadAuthoringSession,
  remoteReplacesDraft,
  type AuthoringLifecycle,
} from "@/lib/authoring-session";
import type { ScopedFlow } from "@apeyron-engineering/shared-types";
import type {
  ScopedFlowAuthoringSnapshot,
  ScopedFlowStoryResourceCreate,
} from "@/features/studio-flow/codec/scoped-flow-projection";

export const scopedFlowScopeKey = (scope: {
  serverId: string;
  compositionId: string | undefined;
  worldKey: string;
  requestedScope: string;
  ownerHandle: string;
}) => `${scope.serverId}:${scope.compositionId ?? ""}:${scope.worldKey}:${scope.requestedScope}:${scope.ownerHandle}`;

export interface ScopedFlowSessionAdapter {
  load(): Promise<ScopedFlowAuthoringSnapshot>;
  save(
    flow: ScopedFlow,
    baseline: ScopedFlowAuthoringSnapshot,
    storyResourceCreates?: ScopedFlowStoryResourceCreate[],
  ): Promise<ScopedFlowAuthoringSnapshot>;
}

export type ScopedFlowLifecycle = AuthoringLifecycle;
export interface ScopedFlowSessionState {
  scopeKey: string;
  snapshot: ScopedFlowAuthoringSnapshot | null;
  flow: ScopedFlow | null;
  destinations: ScopedFlowAuthoringSnapshot["destinations"];
  storyResources: ScopedFlowAuthoringSnapshot["storyResources"];
  lifecycle: ScopedFlowLifecycle;
  dirty: boolean;
  saving: boolean;
}

export interface ScopedFlowAuthoringSession {
  getState(): ScopedFlowSessionState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  acceptRemote(snapshot: ScopedFlowAuthoringSnapshot, scopeKey?: string): void;
  update(flow: ScopedFlow | ((draft: ScopedFlow) => ScopedFlow)): void;
  save(storyResourceCreates?: ScopedFlowStoryResourceCreate[]): Promise<void>;
  reload(): Promise<void>;
}

export function createScopedFlowAuthoringSession(input: {
  scopeKey: string;
  adapter: ScopedFlowSessionAdapter;
}): ScopedFlowAuthoringSession {
  let activeSave: Promise<void> | null = null;
  const store = createAuthoringSessionStore<ScopedFlowSessionState>({
    scopeKey: input.scopeKey,
    snapshot: null,
    flow: null,
    destinations: [],
    storyResources: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  });
  const { getState, set, subscribe } = store;
  const replace = (snapshot: ScopedFlowAuthoringSnapshot, scopeKey = getState().scopeKey) =>
    set({
      scopeKey,
      snapshot,
      flow: structuredClone(snapshot.flow),
      destinations: structuredClone(snapshot.destinations),
      storyResources: structuredClone(snapshot.storyResources),
      lifecycle: "clean",
      dirty: false,
      saving: false,
    });
  const performSave = async (storyResourceCreates: ScopedFlowStoryResourceCreate[] = []): Promise<void> => {
    const state = getState();
    if (!state.flow || !state.snapshot) return;
    const draft = structuredClone(state.flow);
    set({ saving: true, lifecycle: "saving" });
    try {
      replace(await input.adapter.save(draft, state.snapshot, storyResourceCreates));
    } catch (error) {
      set(failedSavePatch(error));
      throw error;
    }
  };
  return {
    getState,
    subscribe,
    load: () => loadAuthoringSession(store, async () => replace(await input.adapter.load())),
    acceptRemote(snapshot, scopeKey = getState().scopeKey) {
      if (remoteReplacesDraft(getState(), scopeKey)) {
        replace(snapshot, scopeKey);
      } else {
        set({
          destinations: structuredClone(snapshot.destinations),
          storyResources: structuredClone(snapshot.storyResources),
        });
      }
    },
    update(update) {
      const state = getState();
      if (!state.flow || state.saving || state.lifecycle === "conflicted") return;
      const flow = typeof update === "function" ? update(state.flow) : update;
      const dirty = JSON.stringify(flow) !== JSON.stringify(state.snapshot?.flow);
      set({ flow, dirty, lifecycle: dirty ? "dirty" : "clean" });
    },
    async save(storyResourceCreates = []) {
      if (activeSave) return activeSave;
      activeSave = performSave(storyResourceCreates).finally(() => {
        activeSave = null;
      });
      return activeSave;
    },
    async reload() {
      replace(await input.adapter.load());
    },
  };
}
