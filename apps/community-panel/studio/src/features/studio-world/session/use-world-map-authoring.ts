"use client";

import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { canonicalJson } from "@apeyron-engineering/shared-types";
import {
  didCompositionSnapshotRefreshSucceed,
  isWorldMapConflict,
  useAuthoringWorldMapData,
} from "@/features/studio-world/data/world-map-data";
import {
  changedRowCount,
  mapFromComposition,
  planAuthoringSaveUnit,
  type AuthoringSaveUnit,
  type CompositionRows,
} from "@/features/studio-world/codec/composition-codec";
import { normalizeWorldMap, type WorldMap } from "@/features/authoring-kernel/public";
import { planPlacementReassignment } from "@/features/studio-world/domain/placement-reassignment";
import { findUnresolvedPlacements } from "@/features/studio-world/domain/unresolved-placements";
import {
  createWorldMapAuthoringSession,
  isWorldMapSessionDirty,
  type WorldMapAuthoringSessionStore,
} from "./world-map-authoring-session";
import { useEnsureComposition } from "./use-ensure-composition";
import { observeSnapshotCache } from "./world-map-snapshot-cache";
import { useOptionalWorldMapAuthoringSessionStore } from "./world-map-session-provider";
import {
  acceptWorldMapWrite,
  refreshedWorldMapSnapshot,
  rowsForWorldMapSave,
  useWorldMapSessionCoordinator,
  type WorldMapRemoteSnapshot,
} from "./use-world-map-session-coordinator";

import { mapNodeCommandBatch } from "@/features/studio-world/codec/node-command-batch";

export type { AuthoringSaveUnit } from "@/features/studio-world/codec/composition-codec";

const EMPTY_ROWS: CompositionRows = { components: [], placements: [] };

function useSessionSelector<T>(
  store: WorldMapAuthoringSessionStore | null,
  selector: (state: ReturnType<WorldMapAuthoringSessionStore["getState"]>) => T,
  fallback: T,
) {
  return useSyncExternalStore<T>(
    store ? store.subscribe : () => () => undefined,
    store ? () => selector(store.getState()) : () => fallback,
    store ? () => selector(store.getInitialState()) : () => fallback,
  );
}

export function useAuthoringWorldMap(
  serverId: string,
  worldKey = "world",
  discoveredWorldKeys: string[] = [worldKey],
  options: {
    createAuthoringSession?: typeof createWorldMapAuthoringSession;
    subscribeToDraft?: boolean;
  } = {},
) {
  const discoveredWorldCount = discoveredWorldKeys.length;
  const scopeKey = `${serverId}:${worldKey}:authoring`;
  const {
    compositionQuery,
    ensureComposition,
    readSnapshotCache,
    saveCompositionUnitAsync,
    executePageNodeCommandBatchAsync,
    snapshotQuery,
    updatePlacementAsync,
  } = useAuthoringWorldMapData(serverId);
  const refetchSnapshot = snapshotQuery.refetch;

  const providerStore = useOptionalWorldMapAuthoringSessionStore();
  const fallbackStoreRef = useRef<WorldMapAuthoringSessionStore | null>(null);
  const store =
    providerStore ??
    (() => {
      fallbackStoreRef.current ??= (options.createAuthoringSession ?? createWorldMapAuthoringSession)({
        key: scopeKey,
        historyLimit: 100,
      });
      return fallbackStoreRef.current;
    })();
  const sessionDraft = useSessionSelector(
    store,
    (state) => (options.subscribeToDraft === false ? null : state.draft),
    null,
  );
  const sessionLifecycle = useSessionSelector(store, (state) => state.lifecycle, null);
  const sessionDirty = useSessionSelector(store, isWorldMapSessionDirty, false);

  useEnsureComposition(serverId, compositionQuery, ensureComposition);

  const remoteSnapshot = useMemo(
    () =>
      snapshotQuery.data
        ? {
            rows: {
              components: snapshotQuery.data.components,
              placements: snapshotQuery.data.placements,
            },
            revision: snapshotQuery.data.revision,
            scopeKey,
            worldKey,
            discoveredWorldCount,
          }
        : null,
    [discoveredWorldCount, scopeKey, snapshotQuery.data, worldKey],
  );
  const acceptedSnapshotRef = useRef<WorldMapRemoteSnapshot | null>(null);
  const rememberAcceptedSnapshot = useCallback((snapshot: WorldMapRemoteSnapshot) => {
    acceptedSnapshotRef.current = snapshot;
  }, []);
  useWorldMapSessionCoordinator(
    store,
    remoteSnapshot,
    snapshotQuery.isError || compositionQuery.isError,
    rememberAcceptedSnapshot,
  );

  const map = sessionDraft;
  const rows: CompositionRows = snapshotQuery.data ?? EMPTY_ROWS;

  const patch = useCallback(
    (updater: (previous: WorldMap) => WorldMap) => {
      store.getState().apply((previous) => normalizeWorldMap(updater(previous)));
    },
    [store],
  );
  const replace = useCallback(
    (updater: (previous: WorldMap) => WorldMap) => {
      store?.getState().apply((previous) => normalizeWorldMap(updater(previous)), false);
    },
    [store],
  );
  const undo = useCallback(() => store?.getState().undo(), [store]);
  const redo = useCallback(() => store?.getState().redo(), [store]);

  const pendingMapBatch = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const saveUnit = useCallback(
    async (unit: AuthoringSaveUnit, override?: WorldMap) => {
      const capture = store.getState().beginSave(unit, override ? normalizeWorldMap(override) : undefined);
      if (!capture) return;
      const capturedCompositionId = compositionQuery.data?.id;
      const capturedWorldKey = worldKey;
      const capturedWorldCount = discoveredWorldCount;
      if (!capturedCompositionId) {
        store.getState().saveFailed(capture);
        return;
      }
      let capturedRows: CompositionRows;
      const acceptedAtSave = acceptedSnapshotRef.current;
      try {
        capturedRows = rowsForWorldMapSave(capture, acceptedAtSave);
      } catch (error) {
        store.getState().cancelSave(capture);
        throw error;
      }
      try {
        const operations = await planAuthoringSaveUnit(
          {
            compositionId: capturedCompositionId,
            worldKey: capturedWorldKey,
            discoveredWorldCount: capturedWorldCount,
            map: capture.draft,
            rows: capturedRows,
          },
          capture.unit,
        );
        if (changedRowCount(operations) === 0) {
          const accepted = acceptWorldMapWrite(store, capture, 0, acceptedAtSave);
          if (store.getState().scopeKey === capture.scopeKey) acceptedSnapshotRef.current = accepted;
          return;
        }
        const snapshotScope = {
          scopeKey: capture.scopeKey,
          worldKey: capturedWorldKey,
          discoveredWorldCount: capturedWorldCount,
        };
        const cacheBeforeSave = readSnapshotCache(capturedCompositionId);
        const observationBefore = observeSnapshotCache(cacheBeforeSave, snapshotScope);
        const batch = mapNodeCommandBatch(capturedRows, operations);
        const fingerprint = batch ? canonicalJson({ compositionId: capturedCompositionId, ...batch }) : null;
        if (fingerprint && pendingMapBatch.current?.fingerprint !== fingerprint)
          pendingMapBatch.current = { fingerprint, requestId: crypto.randomUUID() };
        const requestId = fingerprint ? pendingMapBatch.current?.requestId : undefined;
        const saveResult =
          batch && requestId
            ? await executePageNodeCommandBatchAsync({
                compositionId: capturedCompositionId,
                input: { ...batch, requestId },
              })
            : await saveCompositionUnitAsync({ compositionId: capturedCompositionId, input: operations });
        pendingMapBatch.current = null;
        const cacheAfterSave = readSnapshotCache(capturedCompositionId);
        const refreshedSnapshot = refreshedWorldMapSnapshot(
          observationBefore,
          observeSnapshotCache(cacheAfterSave, snapshotScope),
          saveResult.changedRows,
          didCompositionSnapshotRefreshSucceed(saveResult),
        );
        const candidate = refreshedSnapshot ?? (saveResult.changedRows === 0 ? acceptedAtSave : null);
        const acceptedAfterSave = acceptWorldMapWrite(store, capture, saveResult.changedRows, candidate);
        if (store.getState().scopeKey === capture.scopeKey) {
          acceptedSnapshotRef.current = acceptedAfterSave;
        }
      } catch (error) {
        if (isWorldMapConflict(error)) store.getState().conflict(capture);
        else store.getState().saveFailed(capture);
        throw error;
      }
    },
    [
      compositionQuery.data?.id,
      discoveredWorldCount,
      readSnapshotCache,
      saveCompositionUnitAsync,
      executePageNodeCommandBatchAsync,
      store,
      worldKey,
    ],
  );

  const save = useCallback((override?: WorldMap) => saveUnit({ type: "map" }, override), [saveUnit]);
  const reloadUnit = useCallback(async () => {
    const result = await refetchSnapshot();
    if (!result.data) return;
    const reloaded: WorldMapRemoteSnapshot = {
      rows: result.data,
      revision: result.data.revision,
      scopeKey,
      worldKey,
      discoveredWorldCount,
    };
    store
      .getState()
      .reload(mapFromComposition(result.data, worldKey, discoveredWorldCount), result.data.revision, scopeKey);
    acceptedSnapshotRef.current = reloaded;
  }, [discoveredWorldCount, refetchSnapshot, scopeKey, store, worldKey]);

  const unresolvedPlacements = useMemo(
    () => findUnresolvedPlacements(rows.placements, discoveredWorldKeys, discoveredWorldCount, worldKey),
    [discoveredWorldCount, discoveredWorldKeys, rows.placements, worldKey],
  );

  const reassignPlacement = useCallback(
    async (placementId: string, targetWorldKey: string) => {
      const compositionId = compositionQuery.data?.id;
      if (!compositionId) throw new Error("The map hasn't loaded yet.");
      const placement = rows.placements.find((candidate) => candidate.id === placementId);
      if (!placement) throw new Error("Placement to reassign not found.");
      const reassignment = planPlacementReassignment(placement, targetWorldKey);
      if (reassignment.owner === "map") {
        await saveCompositionUnitAsync({ compositionId, input: reassignment.input });
      } else {
        await updatePlacementAsync({ id: reassignment.id, compositionId, input: reassignment.input });
      }
    },
    [compositionQuery.data?.id, rows.placements, saveCompositionUnitAsync, updatePlacementAsync],
  );

  /** Save a new NPC page independently of the map draft. */
  const createNpc = useCallback(
    async (npc: { pageId: string; position: { x: number; z: number } }) => {
      const compositionId = compositionQuery.data?.id;
      if (!compositionId || !snapshotQuery.data) throw new Error("The map hasn't loaded yet.");
      const input = await planAuthoringSaveUnit(
        { compositionId, worldKey, discoveredWorldCount, map: normalizeWorldMap(null), rows },
        { type: "new-npc", ...npc },
      );
      await saveCompositionUnitAsync({ compositionId, input });
    },
    [compositionQuery.data?.id, discoveredWorldCount, rows, saveCompositionUnitAsync, snapshotQuery.data, worldKey],
  );

  return {
    map,
    patch,
    replace,
    undo,
    redo,
    save,
    saveUnit,
    reloadUnit,
    dirty: sessionDirty,
    saving: sessionLifecycle === "saving",
    unresolvedPlacements,
    reassignPlacement,
    createNpc,
  };
}
