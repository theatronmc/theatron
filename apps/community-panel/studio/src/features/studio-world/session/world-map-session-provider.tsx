"use client";

import {
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
} from "react";
import { useStore } from "zustand";
import {
  createWorldMapAuthoringSession,
  type WorldMapAuthoringLifecycle,
  type WorldMapAuthoringSessionState,
  type WorldMapAuthoringSessionStore,
} from "./world-map-authoring-session";

const WorldMapAuthoringSessionContext =
  createContext<WorldMapAuthoringSessionStore | null>(null);

export function WorldMapAuthoringSessionProvider({
  scopeKey,
  historyLimit = 100,
  children,
}: PropsWithChildren<{ scopeKey: string; historyLimit?: number }>) {
  const [store] = useState(() =>
    createWorldMapAuthoringSession({ key: scopeKey, historyLimit }),
  );

  return (
    <WorldMapAuthoringSessionContext.Provider value={store}>
      {children}
    </WorldMapAuthoringSessionContext.Provider>
  );
}

export function useWorldMapAuthoringSessionStore(): WorldMapAuthoringSessionStore {
  const store = useContext(WorldMapAuthoringSessionContext);
  if (!store) {
    throw new Error(
      "World Map authoring session hooks require an authoring session provider.",
    );
  }
  return store;
}

export function useOptionalWorldMapAuthoringSessionStore(): WorldMapAuthoringSessionStore | null {
  return useContext(WorldMapAuthoringSessionContext);
}

export function useWorldMapAuthoringSession<T>(
  selector: (state: WorldMapAuthoringSessionState) => T,
): T {
  return useStore(useWorldMapAuthoringSessionStore(), selector);
}

export function useWorldMapSessionScopeKey(): string {
  return useWorldMapAuthoringSession((state) => state.scopeKey);
}

export function useWorldMapSessionDraft() {
  return useWorldMapAuthoringSession((state) => state.draft);
}

export function useWorldMapSessionLifecycle(): WorldMapAuthoringLifecycle {
  return useWorldMapAuthoringSession((state) => state.lifecycle);
}

export function useWorldMapSessionApply() {
  return useWorldMapAuthoringSession((state) => state.apply);
}

export function useWorldMapSessionUndo() {
  return useWorldMapAuthoringSession((state) => state.undo);
}

export function useWorldMapSessionRedo() {
  return useWorldMapAuthoringSession((state) => state.redo);
}
