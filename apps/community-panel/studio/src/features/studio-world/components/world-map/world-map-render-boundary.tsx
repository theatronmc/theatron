"use client";

import {
  createContext,
  Profiler,
  useCallback,
  useContext,
  type PropsWithChildren,
} from "react";

type CommitObserver = (name: string, actualDurationMs: number) => void;

const WorldMapRenderObserverContext = createContext<CommitObserver | null>(null);

export function WorldMapRenderObserverProvider({
  onCommit,
  children,
}: PropsWithChildren<{ onCommit: CommitObserver }>) {
  return (
    <WorldMapRenderObserverContext.Provider value={onCommit}>
      {children}
    </WorldMapRenderObserverContext.Provider>
  );
}

export function WorldMapRenderBoundary({
  name,
  children,
}: PropsWithChildren<{ name: string }>) {
  const observer = useContext(WorldMapRenderObserverContext);
  const onRender = useCallback(
    (_id: string, _phase: "mount" | "update" | "nested-update", actualDurationMs: number) =>
      observer?.(name, actualDurationMs),
    [name, observer],
  );
  return (
    <Profiler id={name} onRender={onRender}>
      {children}
    </Profiler>
  );
}
