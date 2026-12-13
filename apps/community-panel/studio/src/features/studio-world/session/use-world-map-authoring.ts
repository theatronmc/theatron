"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { CONTENT_KIND, canonicalJson } from "@apeyron-engineering/shared-types";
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
} from "@/features/studio-world/composition/codec";
import { resolvePlacementWorldKey } from "@/features/authoring-kernel/world-model/world-placement";
import { planPlacementReassignment } from "@/features/studio-world/composition/placement-reassignment";
import {
  createWorldMapAuthoringSession,
  isWorldMapSessionDirty,
  type WorldMapAuthoringSessionStore,
} from "./world-map-authoring-session";
import { useOptionalWorldMapAuthoringSessionStore } from "./world-map-session-provider";
import {
  acceptWorldMapWrite,
  refreshedWorldMapSnapshot,
  rowsForWorldMapSave,
  useWorldMapSessionCoordinator,
  type WorldMapRemoteSnapshot,
} from "./use-world-map-session-coordinator";
import { normalizeWorldMap, type WorldMap } from "@/features/authoring-kernel/world-model/domain/model";

import { mapNodeCommandBatch } from "@/features/studio-world/composition/node-command-batch";

export type { AuthoringSaveUnit } from "@/features/studio-world/composition/codec";

const AUTHORING_WORLD_POINT_KIND = "world-point";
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
  const store = providerStore ?? (() => {
    fallbackStoreRef.current ??= (
      options.createAuthoringSession ?? createWorldMapAuthoringSession
    )({
      key: scopeKey,
      historyLimit: 100,
    });
    return fallbackStoreRef.current;
  })();
  const sessionDraft = useSessionSelector(
    store,
    (state) => options.subscribeToDraft === false ? null : state.draft,
    null,
  );
  const sessionLifecycle = useSessionSelector(
    store,
    (state) => state.lifecycle,
    null,
  );
  const sessionDirty = useSessionSelector(
    store,
    isWorldMapSessionDirty,
    false,
  );

  const ensureCompositionMutate = ensureComposition.mutate;
  const ensureAttemptRef = useRef<{
    serverId: string;
    queryUpdatedAt: number;
  } | null>(null);
  useEffect(() => {
    const attempt = ensureAttemptRef.current;
    if (
      compositionQuery.isLoading ||
      !compositionQuery.isSuccess ||
      compositionQuery.data ||
      ensureComposition.isPending ||
      (attempt?.serverId === serverId &&
        attempt.queryUpdatedAt === compositionQuery.dataUpdatedAt)
    )
      return;
    ensureAttemptRef.current = {
      serverId,
      queryUpdatedAt: compositionQuery.dataUpdatedAt,
    };
    ensureCompositionMutate(serverId);
  }, [
    compositionQuery.data,
    compositionQuery.dataUpdatedAt,
    compositionQuery.isLoading,
    compositionQuery.isSuccess,
    ensureComposition.isPending,
    ensureCompositionMutate,
    serverId,
  ]);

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
  const rememberAcceptedSnapshot = useCallback(
    (snapshot: WorldMapRemoteSnapshot) => {
      acceptedSnapshotRef.current = snapshot;
    },
    [],
  );
  useWorldMapSessionCoordinator(
    store,
    remoteSnapshot,
    snapshotQuery.isError || compositionQuery.isError,
    rememberAcceptedSnapshot,
  );

  const map = sessionDraft;
  const rows: CompositionRows = snapshotQuery.data ?? EMPTY_ROWS;

  const patch = useCallback((updater: (previous: WorldMap) => WorldMap) => {
    store.getState().apply((previous) => normalizeWorldMap(updater(previous)));
  }, [store]);
  const replace = useCallback((updater: (previous: WorldMap) => WorldMap) => {
    store
      ?.getState()
      .apply((previous) => normalizeWorldMap(updater(previous)), false);
  }, [store]);
  const undo = useCallback(() => store?.getState().undo(), [store]);
  const redo = useCallback(() => store?.getState().redo(), [store]);

  const pendingMapBatch = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const saveUnit = useCallback(
    async (unit: AuthoringSaveUnit, override?: WorldMap) => {
      const capture = store
        .getState()
        .beginSave(unit, override ? normalizeWorldMap(override) : undefined);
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
        capturedRows = rowsForWorldMapSave(
          capture,
          acceptedAtSave,
        );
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
        const cacheBeforeSave = readSnapshotCache(capturedCompositionId);
        const snapshotBeforeSave = cacheBeforeSave?.data
          ? {
              rows: cacheBeforeSave.data,
              revision: cacheBeforeSave.data.revision,
              scopeKey: capture.scopeKey,
              worldKey: capturedWorldKey,
              discoveredWorldCount: capturedWorldCount,
            }
          : null;
        const batch = mapNodeCommandBatch(capturedRows, operations);
        const fingerprint = batch ? canonicalJson({ compositionId: capturedCompositionId, ...batch }) : null;
        if (fingerprint && pendingMapBatch.current?.fingerprint !== fingerprint)
          pendingMapBatch.current = { fingerprint, requestId: crypto.randomUUID() };
        const saveResult = batch
          ? await executePageNodeCommandBatchAsync({ compositionId: capturedCompositionId, input: { ...batch, requestId: pendingMapBatch.current!.requestId } })
          : await saveCompositionUnitAsync({ compositionId: capturedCompositionId, input: operations });
        pendingMapBatch.current = null;
        const cacheAfterSave = readSnapshotCache(capturedCompositionId);
        const snapshotAfterSave = cacheAfterSave?.data
          ? {
              rows: cacheAfterSave.data,
              revision: cacheAfterSave.data.revision,
              scopeKey: capture.scopeKey,
              worldKey: capturedWorldKey,
              discoveredWorldCount: capturedWorldCount,
            }
          : null;
        const refreshedSnapshot = refreshedWorldMapSnapshot(
          {
            snapshot: snapshotBeforeSave,
            dataUpdateCount: cacheBeforeSave?.dataUpdateCount ?? 0,
            status: cacheBeforeSave?.status ?? "pending",
          },
          {
            snapshot: snapshotAfterSave,
            dataUpdateCount: cacheAfterSave?.dataUpdateCount ?? 0,
            status: cacheAfterSave?.status ?? "pending",
          },
          saveResult.changedRows,
          didCompositionSnapshotRefreshSucceed(saveResult),
        );
        const candidate =
          refreshedSnapshot ??
          (saveResult.changedRows === 0 ? acceptedAtSave : null);
        const acceptedAfterSave = acceptWorldMapWrite(
          store,
          capture,
          saveResult.changedRows,
          candidate,
        );
        if (store.getState().scopeKey === capture.scopeKey) {
          acceptedSnapshotRef.current = acceptedAfterSave;
        }
      } catch (error) {
        if (isWorldMapConflict(error))
          store.getState().conflict(capture);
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

  const save = useCallback(
    (override?: WorldMap) => saveUnit({ type: "map" }, override),
    [saveUnit],
  );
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
    store.getState().reload(
      mapFromComposition(result.data, worldKey, discoveredWorldCount),
      result.data.revision,
      scopeKey,
    );
    acceptedSnapshotRef.current = reloaded;
  }, [discoveredWorldCount, refetchSnapshot, scopeKey, store, worldKey]);

  const unresolvedPlacements = useMemo(() => {
    const known = new Set(discoveredWorldKeys);
    return rows.placements
      .filter((placement) =>
        [CONTENT_KIND.REGION, AUTHORING_WORLD_POINT_KIND].includes(placement.kind),
      )
      .filter((placement) => {
        const resolved = resolvePlacementWorldKey(
          placement,
          discoveredWorldCount,
          worldKey,
        );
        return resolved === null || !known.has(resolved);
      })
      .map((placement) => ({
        id: placement.id,
        key: placement.key,
        label: placement.label,
        worldKey:
          typeof placement.body.worldKey === "string"
            ? placement.body.worldKey
            : typeof placement.body.world === "string"
              ? placement.body.world
              : null,
      }));
  }, [discoveredWorldCount, discoveredWorldKeys, rows.placements, worldKey]);

  const reassignPlacement = useCallback(async (placementId: string, targetWorldKey: string) => {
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
  }, [compositionQuery.data?.id, rows.placements, saveCompositionUnitAsync, updatePlacementAsync]);

  /** Save a new NPC page independently of the map draft. */
  const createNpc = useCallback(async (npc: { pageId: string; position: { x: number; z: number } }) => {
    const compositionId = compositionQuery.data?.id;
    if (!compositionId || !snapshotQuery.data) throw new Error("The map hasn't loaded yet.");
    const input = await planAuthoringSaveUnit(
      { compositionId, worldKey, discoveredWorldCount, map: normalizeWorldMap(null), rows },
      { type: "new-npc", ...npc },
    );
    await saveCompositionUnitAsync({ compositionId, input });
  }, [compositionQuery.data?.id, discoveredWorldCount, rows, saveCompositionUnitAsync, snapshotQuery.data, worldKey]);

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
