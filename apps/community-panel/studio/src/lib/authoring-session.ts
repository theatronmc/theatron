export type AuthoringLifecycle = "initial" | "clean" | "dirty" | "saving" | "conflicted" | "load-error" | "save-error";

export interface AuthoringSessionState {
  scopeKey: string;
  lifecycle: AuthoringLifecycle;
  dirty: boolean;
  saving: boolean;
}

export interface AuthoringSessionStore<S extends AuthoringSessionState> {
  getState(): S;
  subscribe(listener: () => void): () => void;
  set(patch: Partial<S>): void;
}

export function createAuthoringSessionStore<S extends AuthoringSessionState>(initial: S): AuthoringSessionStore<S> {
  const listeners = new Set<() => void>();
  let state = initial;
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
  };
}

export async function loadAuthoringSession(
  store: AuthoringSessionStore<AuthoringSessionState>,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    store.set({ lifecycle: "load-error" });
    throw error;
  }
}

export function failedSavePatch(error: unknown): Pick<AuthoringSessionState, "saving" | "dirty" | "lifecycle"> {
  const status =
    typeof error === "object" && error !== null && "status" in error ? (error as { status?: unknown }).status : null;
  return { saving: false, dirty: true, lifecycle: status === 409 ? "conflicted" : "save-error" };
}

export function remoteReplacesDraft(state: AuthoringSessionState, scopeKey: string): boolean {
  return (
    scopeKey !== state.scopeKey ||
    state.lifecycle === "initial" ||
    state.lifecycle === "clean" ||
    state.lifecycle === "load-error"
  );
}
