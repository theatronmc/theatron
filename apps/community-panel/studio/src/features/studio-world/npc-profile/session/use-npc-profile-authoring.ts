"use client";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useNpcProfileAuthoringData } from "@/features/studio-world/npc-profile/data/npc-profile-authoring-data";
import {
  npcProfileAcceptedWithoutRefresh,
  npcProfileProjectionToCatalog,
  npcProfileSaveInput,
} from "@/features/studio-world/npc-profile/codec/npc-profile-projection";
import {
  canonicalJson,
  type PageNodeCommandBatchRequest,
  type PageNodeCommandRequest,
  type PageNodeCommandResult,
} from "@apeyron-engineering/shared-types";
import {
  npcProfileNodeCommands,
  npcProfilePageRemoval,
} from "@/features/studio-world/npc-profile/codec/npc-profile-node-commands";
import { createNpcProfileAuthoringSession, type NpcProfileSessionAdapter } from "./npc-profile-authoring-session";

export function useNpcProfileAuthoring(input: { serverId: string; worldKey: string; resourceKey?: string }) {
  const { composition, compositionId, catalogQuery, focusQuery, mutation, nodeMutation, batchMutation } =
    useNpcProfileAuthoringData(input);
  const pendingCommands = useRef<{ key: string; input: PageNodeCommandRequest } | null>(null);
  const pendingRemoval = useRef<{ key: string; input: PageNodeCommandBatchRequest } | null>(null);
  const scopeKey = `${input.serverId}:${input.worldKey}:${input.resourceKey ?? "catalog"}`;
  const adapter: NpcProfileSessionAdapter = {
    load: async () => {
      const result = await focusQuery.refetch();
      if (!result.isSuccess || !result.data) throw result.error ?? new Error("NPC profile not found.");
      return npcProfileProjectionToCatalog(result.data, input.worldKey);
    },
    save: async (map, baseline) => {
      const removal = npcProfilePageRemoval(baseline, map);
      if (removal) {
        const key = canonicalJson({ compositionId: baseline.compositionId, ...removal });
        if (pendingRemoval.current?.key !== key)
          pendingRemoval.current = { key, input: { requestId: crypto.randomUUID(), ...removal } };
        await batchMutation.mutateAsync({ compositionId: baseline.compositionId, input: pendingRemoval.current.input });
        pendingRemoval.current = null;
        return {
          ...baseline,
          map,
          focus: null,
          roster: baseline.roster.filter((item) => item.resourceKey !== input.resourceKey),
        };
      }
      const saveInput = await npcProfileSaveInput(baseline, map);
      let commandResult: PageNodeCommandResult | undefined;
      let committed = false;
      if (saveInput) {
        const payload = npcProfileNodeCommands(baseline, saveInput);
        if (payload) {
          if (payload.commands.length) {
            const key = canonicalJson({ compositionId: baseline.compositionId, ...payload });
            if (pendingCommands.current?.key !== key)
              pendingCommands.current = { key, input: { requestId: crypto.randomUUID(), ...payload } };
            commandResult = await nodeMutation.mutateAsync({
              compositionId: baseline.compositionId,
              input: pendingCommands.current.input,
            });
            committed = true;
          }
        } else {
          await mutation.mutateAsync({ compositionId: baseline.compositionId, input: saveInput });
          committed = true;
        }
      }
      const refreshed = await focusQuery.refetch();
      if (!refreshed.isSuccess || !refreshed.data)
        return committed ? npcProfileAcceptedWithoutRefresh(baseline, map, commandResult) : { ...baseline, map };
      return npcProfileProjectionToCatalog(refreshed.data, input.worldKey);
    },
  };
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const sessionScopeKey = `${input.serverId}:${input.worldKey}`;
  const session = useMemo(
    () =>
      createNpcProfileAuthoringSession({
        scopeKey: sessionScopeKey,
        adapter: {
          load: () => adapterRef.current.load(),
          save: (map, baseline) => adapterRef.current.save(map, baseline),
        },
      }),
    [sessionScopeKey, compositionId],
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  useEffect(() => {
    if (focusQuery.data) session.acceptRemote(npcProfileProjectionToCatalog(focusQuery.data, input.worldKey), scopeKey);
  }, [focusQuery.data, input.worldKey, scopeKey, session]);
  useEffect(() => {
    if (!catalogQuery.data) return;
    if (!input.resourceKey)
      session.acceptRemote(npcProfileProjectionToCatalog(catalogQuery.data, input.worldKey), scopeKey);
    else session.refreshCatalog(catalogQuery.data.roster);
  }, [catalogQuery.data, input.resourceKey, input.worldKey, scopeKey, session]);
  const activeResourceKey = state.snapshot?.focus?.resourceKey ?? null;
  const profileReady = state.scopeKey === scopeKey && (!input.resourceKey || activeResourceKey === input.resourceKey);
  return {
    map: state.map,
    roster: state.roster,
    dirty: state.dirty,
    saving: state.saving,
    conflicted: state.lifecycle === "conflicted",
    loading: composition.isLoading || catalogQuery.isLoading || (!!input.resourceKey && focusQuery.isLoading),
    loadError: (catalogQuery.isError || (!!input.resourceKey && focusQuery.isError)) && !state.map,
    activeResourceKey,
    profileReady,
    focus: state.snapshot?.focus ?? null,
    update: session.update,
    save: session.save,
    reload: session.reload,
  };
}
