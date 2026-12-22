"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  isScopedFlowNotFound,
  useSaveCompositionUnit,
  useScopedFlowAuthoringProjection,
  useServerComposition,
} from "@/features/studio-flow/data/scoped-flow-authoring-data";
import {
  scopedFlowAcceptedWithoutRefresh,
  scopedFlowProjectionToSnapshot,
  scopedFlowSaveInput,
} from "@/features/studio-flow/codec/scoped-flow-projection";
import { createScopedFlowAuthoringSession } from "./scoped-flow-authoring-session";

export function useScopedFlowAuthoring(input: {
  serverId: string;
  worldKey: string;
  ownerHandle: string;
  requestedScope: "region" | "point-like";
  enabled?: boolean;
}) {
  const composition = useServerComposition(input.serverId);
  const compositionId = composition.data?.id;
  const projection = useScopedFlowAuthoringProjection(
    compositionId,
    input.ownerHandle,
    {
      worldKey: input.worldKey,
      scope: input.requestedScope,
    },
    { enabled: !!compositionId && input.enabled !== false },
  );
  const saveUnit = useSaveCompositionUnit();
  const scopeKey = `${input.serverId}:${input.worldKey}:${input.requestedScope}:${input.ownerHandle}`;
  // The session outlives a render. Its calls go through the latest query and mutation and not the
  // ones of the render that created it.
  const operations = useRef({ projection, saveUnit });
  operations.current = { projection, saveUnit };
  const session = useMemo(
    () =>
      createScopedFlowAuthoringSession({
        scopeKey,
        adapter: {
          load: async () => {
            const result = await operations.current.projection.refetch();
            if (!result.isSuccess || !result.data) throw result.error ?? new Error("Flow not found.");
            return scopedFlowProjectionToSnapshot(result.data);
          },
          save: async (flow, baseline, storyResourceCreates = []) => {
            await operations.current.saveUnit.mutateAsync({
              compositionId: baseline.compositionId,
              input: scopedFlowSaveInput(baseline, flow, storyResourceCreates),
            });
            const refreshed = await operations.current.projection.refetch();
            return refreshed.isSuccess && refreshed.data
              ? scopedFlowProjectionToSnapshot(refreshed.data)
              : scopedFlowAcceptedWithoutRefresh(baseline, flow);
          },
        },
      }),
    [scopeKey],
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => {
    if (projection.data) {
      session.acceptRemote(scopedFlowProjectionToSnapshot(projection.data), scopeKey);
    }
  }, [projection.data, scopeKey, session]);

  return {
    owner: state.snapshot?.owner ?? null,
    flow: state.flow,
    destinations: state.destinations,
    storyResources: state.storyResources,
    dirty: state.dirty,
    saving: state.saving,
    conflicted: state.lifecycle === "conflicted",
    loading: input.enabled !== false && (composition.isLoading || projection.isLoading),
    notFound: input.enabled !== false && isScopedFlowNotFound(projection.error) && !state.flow,
    loadError: input.enabled !== false && projection.isError && !isScopedFlowNotFound(projection.error) && !state.flow,
    update: session.update,
    save: session.save,
    reload: session.reload,
  };
}
