"use client";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { ModuleDescriptor, PlacementDetail, ServerCompositionSummary } from "@apeyron-engineering/shared-types";
import {
  useCompositionPlacements,
  useEnsureServerComposition,
  useSaveCompositionUnit,
  useServerComposition,
} from "@/features/authoring-kernel/public";
import { ApiError } from "@/lib/api-transport";
import { queryKeys } from "@/lib/query-keys";
import {
  RegionBehaviorConflictError,
  regionBehaviorSaveUnit,
  regionBehaviorSnapshotFromPlacements,
  type RegionBehaviorAdapter,
  type RegionBehaviorSnapshot,
  type RegionBehaviorT,
} from "./region-behavior-adapter";
import {
  createRegionBehaviorSession,
  type RegionBehaviorAuthoringState,
  type RegionBehaviorSession,
} from "./region-behavior-session";

export interface RegionBehaviorAuthoring {
  state: RegionBehaviorAuthoringState;
  addBehavior: RegionBehaviorSession["addBehavior"];
  updateBehavior: RegionBehaviorSession["updateBehavior"];
  removeBehavior: RegionBehaviorSession["removeBehavior"];
  moveBehavior: RegionBehaviorSession["moveBehavior"];
  save: RegionBehaviorSession["save"];
  reload: RegionBehaviorSession["reload"];
}

interface QuerySnapshot<T> {
  data: T | undefined;
  error: Error | null;
  isFetching: boolean;
  isFetchedAfterMount: boolean;
}

interface RegionBehaviorHookReconcileInput {
  enabled: boolean;
  discoveredWorldCount: number;
  descriptors: ModuleDescriptor[];
  composition: QuerySnapshot<ServerCompositionSummary | null>;
  placements: QuerySnapshot<PlacementDetail[]>;
}

interface RegionBehaviorHookCoordinatorInput {
  scope: {
    serverId: string;
    worldKey: string;
    regionHandle: string;
  };
  descriptors: ModuleDescriptor[];
  t: RegionBehaviorT;
  ensureComposition: (serverId: string) => Promise<ServerCompositionSummary>;
  saveUnit: ReturnType<typeof useSaveCompositionUnit>["mutateAsync"];
  fetchPlacements: (compositionId: string) => Promise<PlacementDetail[]>;
}

interface RegionBehaviorProjectionSource {
  compositionId: string;
  discoveredWorldCount: number;
  placements: PlacementDetail[];
}

export interface RegionBehaviorHookCoordinator {
  session: RegionBehaviorSession;
  reconcile(input: RegionBehaviorHookReconcileInput): Promise<void>;
  reload(): Promise<void>;
}

export function regionBehaviorSaveError(error: unknown, t: RegionBehaviorT): unknown {
  return error instanceof ApiError && error.status === 409
    ? new RegionBehaviorConflictError(t("session.conflict"))
    : error;
}

export function regionBehaviorAuthoringSaveError(error: unknown): unknown {
  return error instanceof RegionBehaviorConflictError ? new ApiError(409, error.message) : error;
}

function requireReadySnapshot(
  result: ReturnType<typeof regionBehaviorSnapshotFromPlacements>,
  t: RegionBehaviorT,
): RegionBehaviorSnapshot {
  if (result.status === "ready") return result.snapshot;
  throw new Error(t("session.savedRegionGone"));
}

export async function refetchRegionBehaviorPlacements(
  queryClient: QueryClient,
  compositionId: string,
  t: RegionBehaviorT,
): Promise<PlacementDetail[]> {
  const queryKey = queryKeys.composition.placements(compositionId);
  await queryClient.refetchQueries({ queryKey, exact: true, type: "all" });
  const error = queryClient.getQueryState<PlacementDetail[], Error>(queryKey)?.error;
  if (error) throw error;
  const placements = queryClient.getQueryData<PlacementDetail[]>(queryKey);
  if (placements === undefined) {
    throw new Error(t("session.readBackFailed"));
  }
  return placements;
}

export function createRegionBehaviorHookCoordinator(
  input: RegionBehaviorHookCoordinatorInput,
): RegionBehaviorHookCoordinator {
  const { t } = input;
  let latest: RegionBehaviorHookReconcileInput = {
    enabled: false,
    discoveredWorldCount: 1,
    descriptors: input.descriptors,
    composition: {
      data: undefined,
      error: null,
      isFetching: false,
      isFetchedAfterMount: false,
    },
    placements: {
      data: undefined,
      error: null,
      isFetching: false,
      isFetchedAfterMount: false,
    },
  };
  let descriptors = input.descriptors;
  let initialLoadStarted = false;
  let ensureFailed = false;
  let ensureInFlight: Promise<void> | null = null;
  let synchronizedProjection: RegionBehaviorProjectionSource | null = null;
  let loadedSelectionKey: string | null = null;

  const selectionKey = (compositionId: string, discoveredWorldCount: number) =>
    `${compositionId}\u0000${discoveredWorldCount}`;

  const projectionSource = (source: RegionBehaviorHookReconcileInput): RegionBehaviorProjectionSource | null => {
    const composition = source.composition.data;
    const placements = source.placements.data;
    return composition && placements !== undefined
      ? {
          compositionId: composition.id,
          discoveredWorldCount: source.discoveredWorldCount,
          placements,
        }
      : null;
  };

  const sameProjection = (left: RegionBehaviorProjectionSource | null, right: RegionBehaviorProjectionSource) =>
    !!left &&
    left.compositionId === right.compositionId &&
    left.discoveredWorldCount === right.discoveredWorldCount &&
    left.placements === right.placements;

  const rememberPlacements = (
    placements: PlacementDetail[],
    source: Pick<RegionBehaviorProjectionSource, "compositionId" | "discoveredWorldCount">,
  ) => {
    latest = {
      ...latest,
      placements: {
        data: placements,
        error: null,
        isFetching: false,
        isFetchedAfterMount: true,
      },
    };
    synchronizedProjection = { ...source, placements };
  };

  const adapter: RegionBehaviorAdapter = {
    load: async () => {
      const composition = latest.composition.data;
      const placements = latest.placements.data;
      if (!composition || placements === undefined) {
        throw new Error(t("session.compositionNotReady"));
      }
      loadedSelectionKey = selectionKey(composition.id, latest.discoveredWorldCount);
      return regionBehaviorSnapshotFromPlacements(
        {
          compositionId: composition.id,
          placements,
          regionHandle: input.scope.regionHandle,
          worldKey: input.scope.worldKey,
          discoveredWorldCount: latest.discoveredWorldCount,
        },
        t,
      );
    },
    save: async (snapshot, draft) => {
      const discoveredWorldCount = latest.discoveredWorldCount;
      const currentCompositionId = latest.composition.data?.id;
      if (
        !currentCompositionId ||
        loadedSelectionKey !== selectionKey(currentCompositionId, discoveredWorldCount) ||
        snapshot.compositionId !== currentCompositionId
      ) {
        throw new RegionBehaviorConflictError(t("session.selectionChanged"));
      }
      try {
        await input.saveUnit(regionBehaviorSaveUnit(snapshot, draft));
        const placements = await input.fetchPlacements(snapshot.compositionId);
        rememberPlacements(placements, {
          compositionId: snapshot.compositionId,
          discoveredWorldCount,
        });
        return requireReadySnapshot(
          regionBehaviorSnapshotFromPlacements(
            {
              compositionId: snapshot.compositionId,
              placements,
              regionHandle: input.scope.regionHandle,
              worldKey: input.scope.worldKey,
              discoveredWorldCount,
            },
            t,
          ),
          t,
        );
      } catch (error) {
        throw regionBehaviorSaveError(error, t);
      }
    },
  };
  const session = createRegionBehaviorSession({ adapter, descriptors, t });
  const canReplaceSessionState = () => {
    const state = session.getState();
    return state.status !== "ready" || (!state.dirty && !state.saving && !state.conflict);
  };
  const publishLoadError = (error: unknown) => {
    if (initialLoadStarted && !canReplaceSessionState()) return;
    synchronizedProjection = null;
    session.reportLoadError(error);
  };

  return {
    session,
    reload: async () => {
      const composition = latest.composition.data;
      if (!composition) {
        throw new Error(t("session.compositionNotReady"));
      }
      const placements = await input.fetchPlacements(composition.id);
      rememberPlacements(placements, {
        compositionId: composition.id,
        discoveredWorldCount: latest.discoveredWorldCount,
      });
      await session.reload();
    },
    reconcile: async (next) => {
      latest = next;
      if (descriptors !== next.descriptors) {
        descriptors = next.descriptors;
        session.refreshDescriptors(descriptors);
      }

      if (!next.enabled) {
        ensureFailed = false;
        return;
      }

      if (next.composition.isFetching) {
        if (next.composition.data === null) ensureFailed = false;
        return;
      }
      if (next.composition.error) {
        publishLoadError(next.composition.error);
        return;
      }
      if (next.composition.data === undefined) return;
      if (next.composition.data === null) {
        if (ensureFailed) return;
        if (!ensureInFlight) {
          ensureInFlight = input
            .ensureComposition(input.scope.serverId)
            .then(() => undefined)
            .catch((error: unknown) => {
              ensureFailed = true;
              publishLoadError(error);
            })
            .finally(() => {
              ensureInFlight = null;
            });
        }
        await ensureInFlight;
        return;
      }

      ensureFailed = false;
      if (next.placements.isFetching || !next.placements.isFetchedAfterMount) return;
      if (next.placements.error) {
        publishLoadError(next.placements.error);
        return;
      }
      if (next.placements.data === undefined) return;

      const nextProjection = projectionSource(next);
      if (!nextProjection) return;

      if (initialLoadStarted) {
        if (sameProjection(synchronizedProjection, nextProjection) || !canReplaceSessionState()) return;
        synchronizedProjection = nextProjection;
        await session.reload();
        return;
      }

      initialLoadStarted = true;
      synchronizedProjection = nextProjection;
      await session.load();
    },
  };
}

export function useRegionBehaviorAuthoring(input: {
  enabled: boolean;
  serverId: string;
  regionHandle: string;
  worldKey: string;
  discoveredWorldCount: number;
  descriptors: ModuleDescriptor[];
}): RegionBehaviorAuthoring {
  const compositionQuery = useServerComposition(input.enabled ? input.serverId : undefined);
  const ensureComposition = useEnsureServerComposition();
  const compositionId = input.enabled ? compositionQuery.data?.id : undefined;
  const placementsQuery = useCompositionPlacements(compositionId);
  const saveCompositionUnit = useSaveCompositionUnit();
  const queryClient = useQueryClient();
  const translator = useTranslations("FlowRegionBehaviors");
  // Read translations via a ref so language changes keep the current session draft.
  const translatorRef = useRef(translator);
  translatorRef.current = translator;
  const t = useMemo(
    () => ((...args: Parameters<RegionBehaviorT>) => translatorRef.current(...args)) as RegionBehaviorT,
    [],
  );

  const operations = useRef({
    ensureComposition: ensureComposition.mutateAsync,
    saveUnit: saveCompositionUnit.mutateAsync,
    queryClient,
  });
  operations.current = {
    ensureComposition: ensureComposition.mutateAsync,
    saveUnit: saveCompositionUnit.mutateAsync,
    queryClient,
  };

  // A new coordinator starts from the descriptors of the render that creates it. A later change to
  // the descriptors reaches the one in use through `reconcile`, and does not replace it.
  const latestDescriptors = useRef(input.descriptors);
  latestDescriptors.current = input.descriptors;

  const coordinator = useMemo(
    () =>
      createRegionBehaviorHookCoordinator({
        scope: {
          serverId: input.serverId,
          worldKey: input.worldKey,
          regionHandle: input.regionHandle,
        },
        descriptors: latestDescriptors.current,
        t,
        ensureComposition: (serverId) => operations.current.ensureComposition(serverId),
        saveUnit: (saveInput) => operations.current.saveUnit(saveInput),
        fetchPlacements: (capturedCompositionId) =>
          refetchRegionBehaviorPlacements(operations.current.queryClient, capturedCompositionId, t),
      }),
    [input.regionHandle, input.serverId, input.worldKey, t],
  );
  const session = coordinator.session;

  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => {
    void coordinator.reconcile({
      enabled: input.enabled,
      discoveredWorldCount: input.discoveredWorldCount,
      descriptors: input.descriptors,
      composition: {
        data: compositionQuery.data,
        error: compositionQuery.error,
        isFetching: compositionQuery.isFetching,
        isFetchedAfterMount: compositionQuery.isFetchedAfterMount,
      },
      placements: {
        data: placementsQuery.data,
        error: placementsQuery.error,
        isFetching: placementsQuery.isFetching,
        isFetchedAfterMount: placementsQuery.isFetchedAfterMount,
      },
    });
  }, [
    compositionQuery.data,
    compositionQuery.error,
    compositionQuery.isFetchedAfterMount,
    compositionQuery.isFetching,
    coordinator,
    input.descriptors,
    input.discoveredWorldCount,
    input.enabled,
    placementsQuery.data,
    placementsQuery.error,
    placementsQuery.isFetchedAfterMount,
    placementsQuery.isFetching,
  ]);

  const addBehavior = useCallback<RegionBehaviorSession["addBehavior"]>(
    (type, position) => session.addBehavior(type, position),
    [session],
  );
  const updateBehavior = useCallback<RegionBehaviorSession["updateBehavior"]>(
    (id, configuration) => session.updateBehavior(id, configuration),
    [session],
  );
  const removeBehavior = useCallback<RegionBehaviorSession["removeBehavior"]>(
    (id) => session.removeBehavior(id),
    [session],
  );
  const moveBehavior = useCallback<RegionBehaviorSession["moveBehavior"]>(
    (id, position) => session.moveBehavior(id, position),
    [session],
  );
  const save = useCallback<RegionBehaviorSession["save"]>(async () => {
    try {
      await session.save();
    } catch (error) {
      throw regionBehaviorAuthoringSaveError(error);
    }
  }, [session]);
  const reload = useCallback<RegionBehaviorSession["reload"]>(() => coordinator.reload(), [coordinator]);

  return useMemo(
    () => ({
      state,
      addBehavior,
      updateBehavior,
      removeBehavior,
      moveBehavior,
      save,
      reload,
    }),
    [addBehavior, moveBehavior, reload, removeBehavior, save, state, updateBehavior],
  );
}
