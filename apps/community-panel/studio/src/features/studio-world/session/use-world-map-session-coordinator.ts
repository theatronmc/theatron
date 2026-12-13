"use client";

import { useEffect } from "react";
import type { CompositionRows } from "@/features/studio-world/composition/codec";
import { mapFromComposition } from "@/features/studio-world/composition/codec";
import type { WorldMapAuthoringSessionStore } from "./world-map-authoring-session";
import type { WorldMapSaveCapture } from "./world-map-authoring-session";

export interface WorldMapRemoteSnapshot {
  rows: CompositionRows;
  revision: string;
  scopeKey: string;
  worldKey: string;
  discoveredWorldCount: number;
}

export interface WorldMapSnapshotCacheObservation {
  readonly snapshot: WorldMapRemoteSnapshot | null;
  readonly dataUpdateCount: number;
  readonly status: "pending" | "error" | "success";
}

export function coordinateWorldMapSnapshot(
  store: WorldMapAuthoringSessionStore,
  snapshot: WorldMapRemoteSnapshot,
): boolean {
  store.getState().acceptRemote(
    mapFromComposition(
      snapshot.rows,
      snapshot.worldKey,
      snapshot.discoveredWorldCount,
    ),
    snapshot.revision,
    snapshot.scopeKey,
  );
  const accepted = store.getState();
  return (
    accepted.scopeKey === snapshot.scopeKey &&
    accepted.baselineRevision === snapshot.revision
  );
}

export function rowsForWorldMapSave(
  capture: WorldMapSaveCapture,
  accepted: WorldMapRemoteSnapshot | null,
): CompositionRows {
  if (
    !accepted ||
    accepted.scopeKey !== capture.scopeKey ||
    accepted.revision !== capture.baselineRevision
  ) {
    throw new Error(
      "The accepted authoring version doesn't match the session being saved.",
    );
  }
  return accepted.rows;
}

export function refreshedWorldMapSnapshot(
  before: WorldMapSnapshotCacheObservation,
  after: WorldMapSnapshotCacheObservation,
  changedRows: number,
  mutationRefreshSucceeded: boolean,
): WorldMapRemoteSnapshot | null {
  if (
    !mutationRefreshSucceeded ||
    after.status !== "success" ||
    !after.snapshot ||
    after.dataUpdateCount <= before.dataUpdateCount
  ) {
    return null;
  }
  if (
    changedRows > 0 &&
    before.snapshot?.revision === after.snapshot.revision
  ) {
    return null;
  }
  return after.snapshot;
}

export function acceptWorldMapWrite(
  store: WorldMapAuthoringSessionStore,
  capture: WorldMapSaveCapture,
  changedRows: number,
  latest: WorldMapRemoteSnapshot | null,
): WorldMapRemoteSnapshot | null {
  const fresh =
    latest &&
    (changedRows === 0 || latest.revision !== capture.baselineRevision)
      ? latest
      : null;
  store
    .getState()
    .saveSucceeded(capture, fresh?.revision ?? capture.baselineRevision);

  if (fresh && fresh.revision !== capture.baselineRevision && store.getState().scopeKey === capture.scopeKey) {
    try {
      coordinateWorldMapSnapshot(store, fresh);
    } catch {

      return null;
    }
  }
  return fresh;
}

export function useWorldMapSessionCoordinator(
  store: WorldMapAuthoringSessionStore | null,
  snapshot: WorldMapRemoteSnapshot | null,
  loadFailed: boolean,
  onAccepted?: (snapshot: WorldMapRemoteSnapshot) => void,
): void {
  useEffect(() => {
    if (!store) return;
    if (snapshot) {
      if (coordinateWorldMapSnapshot(store, snapshot)) onAccepted?.(snapshot);
      return;
    }
    if (loadFailed) store.getState().loadFailed();
  }, [loadFailed, onAccepted, snapshot, store]);
}
