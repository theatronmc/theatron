"use client";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ConversationDefinition } from "@apeyron-engineering/shared-types";
import {
  conversationPageOf,
  isConversationNotFound,
  useConversationAuthoringProjection,
  useConversationAuthoringContext,
  useSaveCompositionUnit,
  useServerComposition,
} from "@/features/studio-flow/data/conversation-authoring-data";
import {
  conversationProjectionToSnapshot,
  conversationSaveInput,
} from "@/features/studio-flow/codec/conversation-projection";
import { createConversationAuthoringSession } from "./conversation-authoring-session";

export function useConversationAuthoring(serverId: string, conversationId: string, worldKey = "world") {
  const composition = useServerComposition(serverId);
  const compositionId = composition.data?.id;
  const projection = useConversationAuthoringProjection(compositionId, conversationId);
  const projectionNotFound = isConversationNotFound(projection.error);
  const recoveryContext = useConversationAuthoringContext(compositionId, worldKey, {
    enabled: !!compositionId && projectionNotFound,
  });
  const saveUnit = useSaveCompositionUnit();
  const scopeKey = `${serverId}:${conversationId}`;
  // The session outlives a render. Its calls go through the latest query and mutation and not the
  // ones of the render that created it.
  const operations = useRef({ projection, saveUnit });
  operations.current = { projection, saveUnit };
  const session = useMemo(
    () =>
      createConversationAuthoringSession({
        scopeKey,
        adapter: {
          load: async () => {
            const result = await operations.current.projection.refetch();
            if (!result.isSuccess || !result.data) {
              throw result.error ?? new Error("Dialogue not found.");
            }
            return conversationProjectionToSnapshot(result.data);
          },
          save: async (draft, baseline) => {
            await operations.current.saveUnit.mutateAsync({
              compositionId: baseline.compositionId,
              input: conversationSaveInput(baseline, draft),
            });
            const refreshed = await operations.current.projection.refetch();
            if (refreshed.isSuccess && refreshed.data) {
              return conversationProjectionToSnapshot(refreshed.data);
            }
            return {
              ...baseline,
              conversation: structuredClone(draft),
              component: baseline.component
                ? { ...baseline.component, lockVersion: baseline.component.lockVersion + 1 }
                : null,
              saveIdentityAvailable: baseline.component !== null,
            };
          },
        },
      }),
    [scopeKey],
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => {
    if (projection.data) {
      session.acceptRemote(conversationProjectionToSnapshot(projection.data), scopeKey);
    }
  }, [projection.data, scopeKey, session]);

  useEffect(() => {
    if (recoveryContext.data) {
      session.acceptReferences(recoveryContext.data);
    }
  }, [recoveryContext.data, session]);

  const recover = useCallback(
    (draft: ConversationDefinition) => {
      if (compositionId) session.recover(draft, compositionId);
    },
    [compositionId, session],
  );

  return {
    conversation: state.conversation,
    npc: state.npc,
    destinations: state.destinations,
    storyResources: state.storyResources,
    loading: composition.isLoading || projection.isLoading,
    notFound: projectionNotFound && !state.conversation,
    onPage: state.conversation ? null : conversationPageOf(projection.error),
    loadError: projection.isError && !projectionNotFound && !state.conversation,
    dirty: state.dirty,
    saving: state.saving,
    conflicted: state.lifecycle === "conflicted",
    update: session.update,
    save: session.save,
    reload: session.reload,
    recover,
  };
}
