import type { ScopedFlow } from "@apeyron-engineering/shared-types";
import type {
  ScopedFlowAuthoringSnapshot,
  ScopedFlowStoryResourceCreate,
} from "@/features/studio-flow/codec/scoped-flow-projection";

/** A session lives for one flow of one composition: another composition starts a new one. */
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

export type ScopedFlowLifecycle = "initial" | "clean" | "dirty" | "saving" | "conflicted" | "load-error" | "save-error";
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
  const listeners = new Set<() => void>();
  let activeSave: Promise<void> | null = null;
  let state: ScopedFlowSessionState = {
    scopeKey: input.scopeKey,
    snapshot: null,
    flow: null,
    destinations: [],
    storyResources: [],
    lifecycle: "initial",
    dirty: false,
    saving: false,
  };
  const emit = () => listeners.forEach((listener) => listener());
  const set = (patch: Partial<ScopedFlowSessionState>) => {
    state = { ...state, ...patch };
    emit();
  };
  const replace = (snapshot: ScopedFlowAuthoringSnapshot, scopeKey = state.scopeKey) =>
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
    if (!state.flow || !state.snapshot) return;
    const draft = structuredClone(state.flow);
    set({ saving: true, lifecycle: "saving" });
    try {
      replace(await input.adapter.save(draft, state.snapshot, storyResourceCreates));
    } catch (error) {
      const status =
        typeof error === "object" && error && "status" in error ? (error as { status?: unknown }).status : null;
      set({ saving: false, dirty: true, lifecycle: status === 409 ? "conflicted" : "save-error" });
      throw error;
    }
  };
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
        scopeKey !== state.scopeKey ||
        state.lifecycle === "initial" ||
        state.lifecycle === "clean" ||
        state.lifecycle === "load-error"
      ) {
        replace(snapshot, scopeKey);
      } else {
        set({
          destinations: structuredClone(snapshot.destinations),
          storyResources: structuredClone(snapshot.storyResources),
        });
      }
    },
    update(update) {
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
