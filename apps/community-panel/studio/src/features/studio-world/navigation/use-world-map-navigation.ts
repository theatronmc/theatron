"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  normalizeWorldMapUrlState,
  parseWorldMapUrlState,
  worldMapHref,
  type WorldMapUrlSelection,
  type WorldMapUrlState,
} from "@/features/authoring-kernel/public";

export interface WorldMapWorldAvailability {
  worldKeys: readonly string[];
  fallbackWorld: string | null;
}

export interface WorldMapResourceAvailability {
  worldKey: string;
  markerIds: readonly string[];
  regionIds: readonly string[];
}

export interface UseWorldMapNavigationInput {
  pathname: string;
  initialState: WorldMapUrlState;
  worlds: WorldMapWorldAvailability | null;
  resources: readonly WorldMapResourceAvailability[] | null;
  dirty: boolean;
}

interface PendingWorldNavigation {
  revision: number;
  source: "deliberate" | "history" | "prop";
  state: WorldMapUrlState;
  targetHref: string;
  restoredHref: string;
  observedInitialState: WorldMapUrlState | null;
}

interface IgnoredRestoredNavigation {
  revision: number;
  targetHref: string;
  restoredHref: string;
}

function sameState(left: WorldMapUrlState, right: WorldMapUrlState): boolean {
  return worldMapHref("", left) === worldMapHref("", right);
}

function normalizeAvailableState(
  state: WorldMapUrlState,
  worlds: WorldMapWorldAvailability,
  resources: readonly WorldMapResourceAvailability[] | null,
): WorldMapUrlState {
  const availableWorlds = new Set(worlds.worldKeys);
  const fallbackWorld =
    worlds.fallbackWorld && availableWorlds.has(worlds.fallbackWorld)
      ? worlds.fallbackWorld
      : worlds.worldKeys[0] ?? null;
  const world =
    state.world && availableWorlds.has(state.world)
      ? state.world
      : fallbackWorld;
  const worldResources = resources?.find(
    (candidate) => candidate.worldKey === world,
  );
  const normalizedWorld = normalizeWorldMapUrlState(state, {
    worldKeys: worlds.worldKeys,
    fallbackWorld: worlds.fallbackWorld,
    markerIds: worldResources?.markerIds ?? [],
    regionIds: worldResources?.regionIds ?? [],
  });

  if (!worldResources) {
    const worldChanged = normalizedWorld.world !== state.world;
    return {
      ...normalizedWorld,
      selection: worldChanged ? null : state.selection,
      panel: worldChanged ? null : state.panel,
    };
  }
  return normalizedWorld;
}

function browserHref(): string | null {
  if (typeof window === "undefined") return null;
  return `${window.location.pathname}${window.location.search}`;
}

export function useWorldMapNavigation({
  pathname,
  initialState,
  worlds,
  resources,
  dirty,
}: UseWorldMapNavigationInput) {
  const router = useRouter();
  const [state, setState] = useState(initialState);
  const [pendingNavigation, setPendingNavigation] = useState(false);
  const stateRef = useRef(state);
  const dirtyRef = useRef(dirty);
  const worldsRef = useRef(worlds);
  const resourcesRef = useRef(resources);
  const pendingNavigationRef = useRef<PendingWorldNavigation | null>(null);
  const ignoredRestoredNavigationRef =
    useRef<IgnoredRestoredNavigation | null>(null);
  const consumedIgnoredInitialStateRef = useRef<WorldMapUrlState | null>(null);
  const nextNavigationRevisionRef = useRef(0);
  const previousInitialHrefRef = useRef(worldMapHref("", initialState));
  const lastNavigationHrefRef = useRef<string | null>(null);
  stateRef.current = state;
  dirtyRef.current = dirty;
  worldsRef.current = worlds;
  resourcesRef.current = resources;

  const normalizedState = useMemo(
    () => worlds
      ? normalizeAvailableState(state, worlds, resources)
      : state,
    [resources, state, worlds],
  );

  useEffect(() => {
    if (!worlds) return;
    if (
      previousInitialHrefRef.current !== worldMapHref("", initialState)
    ) {
      return;
    }
    const href = worldMapHref(pathname, normalizedState);
    if (!sameState(stateRef.current, normalizedState)) {
      stateRef.current = normalizedState;
      setState(normalizedState);
    }
    const currentBrowserHref = browserHref();
    if (currentBrowserHref === href) {
      if (lastNavigationHrefRef.current === href) {
        lastNavigationHrefRef.current = null;
      }
    } else if (lastNavigationHrefRef.current !== href) {
      lastNavigationHrefRef.current = href;
      router.replace(href);
    }
  }, [initialState, normalizedState, pathname, router, worlds]);

  const stageDirtyWorldTransition = useCallback(
    (
      next: WorldMapUrlState,
      source: PendingWorldNavigation["source"],
      observedInitialState: WorldMapUrlState | null = null,
    ): boolean => {
      const current = stateRef.current;
      if (!dirtyRef.current || next.world === current.world) return false;
      const targetHref = worldMapHref(pathname, next);
      const restoredHref = worldMapHref(pathname, current);
      if (source !== "deliberate") {
        lastNavigationHrefRef.current = restoredHref;
        if (browserHref() !== restoredHref) router.replace(restoredHref);
      }
      const previousPending = pendingNavigationRef.current;
      if (
        previousPending &&
        (previousPending.source === source ||
          (previousPending.source !== "deliberate" && source !== "deliberate")) &&
        previousPending.targetHref === targetHref &&
        previousPending.restoredHref === restoredHref
      ) {
        previousPending.state = next;
        if (source === "prop") {
          previousPending.source = "prop";
          previousPending.observedInitialState = observedInitialState;
        }
        return true;
      }
      pendingNavigationRef.current = {
        revision: ++nextNavigationRevisionRef.current,
        source,
        state: next,
        targetHref,
        restoredHref,
        observedInitialState,
      };
      setPendingNavigation(true);
      return true;
    },
    [pathname, router],
  );

  const requestWorld = useCallback(
    (worldKey: string) => {
      ignoredRestoredNavigationRef.current = null;
      consumedIgnoredInitialStateRef.current = null;
      if (!worlds?.worldKeys.includes(worldKey)) return;
      const current = stateRef.current;
      if (current.world === worldKey) return;
      const targetResources = resources?.find(
        (candidate) => candidate.worldKey === worldKey,
      );
      const selection =
        current.selection?.type === "marker" &&
        targetResources?.markerIds.includes(current.selection.id)
          ? current.selection
          : current.selection?.type === "region" &&
              targetResources?.regionIds.includes(current.selection.id)
            ? current.selection
            : null;
      const next = normalizeAvailableState(
        {
          ...current,
          world: worldKey,
          selection,
          panel:
            selection && current.panel === "inspector" ? "inspector" : null,
        },
        worlds,
        resources,
      );
      if (stageDirtyWorldTransition(next, "deliberate")) return;
      const href = worldMapHref(pathname, next);
      stateRef.current = next;
      setState(next);
      lastNavigationHrefRef.current = href;
      router.push(href);
    },
    [pathname, resources, router, stageDirtyWorldTransition, worlds],
  );

  const requestSelection = useCallback(
    (selection: WorldMapUrlSelection) => {
      if (!worlds) return;
      const current = stateRef.current;
      const next: WorldMapUrlState = {
        ...current,
        selection,
        panel: "inspector",
      };
      if (sameState(current, next)) return;
      const href = worldMapHref(pathname, next);
      stateRef.current = next;
      setState(next);
      lastNavigationHrefRef.current = href;
      router.push(href);
    },
    [pathname, router, worlds],
  );
  const clearSelection = useCallback(() => {
    const current = stateRef.current;
    if (!current.selection && !current.panel) return;
    const next: WorldMapUrlState = {
      ...current,
      selection: null,
      panel: null,
    };
    const href = worldMapHref(pathname, next);
    stateRef.current = next;
    setState(next);
    lastNavigationHrefRef.current = href;
    router.push(href);
  }, [pathname, router]);

  useEffect(() => {
    if (!worlds) return;
    const restoreFromHistory = () => {
      ignoredRestoredNavigationRef.current = null;
      consumedIgnoredInitialStateRef.current = null;
      const parsed = parseWorldMapUrlState(
        new URLSearchParams(window.location.search),
      );
      const next = normalizeAvailableState(parsed, worlds, resources);
      if (stageDirtyWorldTransition(next, "history")) return;
      const href = worldMapHref(pathname, next);
      lastNavigationHrefRef.current = href;
      stateRef.current = next;
      setState(next);
      if (browserHref() !== href) router.replace(href);
    };
    window.addEventListener("popstate", restoreFromHistory);
    return () => window.removeEventListener("popstate", restoreFromHistory);
  }, [pathname, resources, router, stageDirtyWorldTransition, worlds]);

  useEffect(() => {
    if (!worlds) return;
    const initialHref = worldMapHref("", initialState);
    if (previousInitialHrefRef.current === initialHref) {
      if (consumedIgnoredInitialStateRef.current !== initialState) {
        consumedIgnoredInitialStateRef.current = null;
      }
      return;
    }
    if (consumedIgnoredInitialStateRef.current === initialState) return;
    const next = normalizeAvailableState(initialState, worlds, resources);
    const nextHref = worldMapHref(pathname, next);
    const ignored = ignoredRestoredNavigationRef.current;
    if (
      ignored?.targetHref === nextHref &&
      (browserHref() === ignored.restoredHref ||
        lastNavigationHrefRef.current === ignored.restoredHref)
    ) {
      ignoredRestoredNavigationRef.current = null;
      consumedIgnoredInitialStateRef.current = initialState;
      return;
    }
    ignoredRestoredNavigationRef.current = null;
    consumedIgnoredInitialStateRef.current = null;
    if (sameState(next, stateRef.current)) {
      previousInitialHrefRef.current = initialHref;
      return;
    }
    if (stageDirtyWorldTransition(next, "prop", initialState)) return;
    previousInitialHrefRef.current = initialHref;
    const href = worldMapHref(pathname, next);
    stateRef.current = next;
    setState(next);
    lastNavigationHrefRef.current = href;
    if (browserHref() !== href) router.replace(href);
  }, [
    initialState,
    pathname,
    resources,
    router,
    stageDirtyWorldTransition,
    worlds,
  ]);

  const confirmPendingNavigation = useCallback(() => {
    const pending = pendingNavigationRef.current;
    if (!pending) return;
    pendingNavigationRef.current = null;
    setPendingNavigation(false);
    ignoredRestoredNavigationRef.current = null;
    consumedIgnoredInitialStateRef.current = null;
    const currentWorlds = worldsRef.current;
    if (
      !currentWorlds ||
      !pending.state.world ||
      !currentWorlds.worldKeys.includes(pending.state.world)
    ) {
      return;
    }
    const currentResources = resourcesRef.current;
    let next = normalizeAvailableState(
      pending.state,
      currentWorlds,
      currentResources,
    );
    const targetResources = currentResources?.find(
      (candidate) => candidate.worldKey === next.world,
    );
    if (next.selection && !targetResources) {
      next = { ...next, selection: null, panel: null };
    }
    const href = worldMapHref(pathname, next);
    stateRef.current = next;
    setState(next);
    lastNavigationHrefRef.current = href;
    router.push(href);
  }, [pathname, router]);
  const cancelPendingNavigation = useCallback(() => {
    const pending = pendingNavigationRef.current;
    if (pending?.source === "history") {
      ignoredRestoredNavigationRef.current = {
        revision: pending.revision,
        targetHref: pending.targetHref,
        restoredHref: pending.restoredHref,
      };
    } else if (pending?.source === "prop" && pending.observedInitialState) {
      consumedIgnoredInitialStateRef.current = pending.observedInitialState;
    }
    pendingNavigationRef.current = null;
    setPendingNavigation(false);
  }, []);

  return {
    state,
    pendingNavigation,
    requestWorld,
    requestSelection,
    clearSelection,
    confirmPendingNavigation,
    cancelPendingNavigation,
  };
}
