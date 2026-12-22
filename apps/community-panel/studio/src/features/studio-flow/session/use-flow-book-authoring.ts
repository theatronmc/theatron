"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  useFlowQuestAuthoringProjection,
  useFlowBookRemoteReads,
  useFlowBookAuthoringProjection,
  useSaveCompositionUnit,
  useExecutePageNodeCommands,
  useExecutePageNodeCommandBatch,
  useServerComposition,
} from "@/features/studio-flow/data/flow-book-authoring-data";
import {
  flowBookProjectionToSnapshot,
  flowBookSaveInputs,
  flowNodeMoveInput,
} from "@/features/studio-flow/codec/flow-book-projection";
import {
  canonicalJson,
  pageDraftAllocationCommands,
  pageNodeCommandsBetween,
  type PageNodeCommandRequest,
  type PageNodeCommandBatchRequest,
  type BookPageBody,
} from "@apeyron-engineering/shared-types";
import { bookEditCommands } from "@/features/studio-flow/codec/book-edit-commands";
import { createFlowBookAuthoringSession } from "./flow-book-authoring-session";
import { FlowBookSessionError } from "@/features/studio-flow/domain/flow-book-session-error";

export function useFlowBookAuthoring(serverId: string, pageId?: string, stagedPageId?: string | null) {
  const composition = useServerComposition(serverId);
  const compositionId = composition.data?.id;
  const projection = useFlowBookAuthoringProjection(compositionId, pageId, stagedPageId);
  const questProjection = useFlowQuestAuthoringProjection(compositionId);
  const remote = useFlowBookRemoteReads();
  const requestedPageId = useRef(pageId);
  requestedPageId.current = pageId;
  const mutation = useSaveCompositionUnit();
  const nodeMutation = useExecutePageNodeCommands();
  const batchMutation = useExecutePageNodeCommandBatch();
  const pendingBatch = useRef<{ key: string; input: PageNodeCommandBatchRequest } | null>(null);
  const executeBatch = async (compositionId: string, payload: Omit<PageNodeCommandBatchRequest, "requestId">) => {
    const key = canonicalJson({ compositionId, ...payload });
    if (pendingBatch.current?.key !== key)
      pendingBatch.current = { key, input: { requestId: crypto.randomUUID(), ...payload } };
    return batchMutation.mutateAsync({ compositionId, input: pendingBatch.current.input });
  };
  const pendingCommands = useRef<{ key: string; input: PageNodeCommandRequest } | null>(null);
  // The session outlives a render. Its save calls go through the latest mutations and not the ones
  // of the render that created it.
  const operations = useRef({ executeBatch, mutation, nodeMutation });
  operations.current = { executeBatch, mutation, nodeMutation };
  const session = useMemo(
    () =>
      createFlowBookAuthoringSession({
        adapter: {
          reorderObjectives: async (pages, questKey, baseline, questTransitions) => {
            await operations.current.mutation.mutateAsync({
              compositionId: baseline.compositionId,
              input: {
                unit: { type: "quest-flow", resourceKey: questKey },
                createComponents: [],
                deleteComponents: [],
                createPlacements: [],
                updatePlacements: [],
                deletePlacements: [],
                updateComponents: pages.map((page) => {
                  const row = baseline.questProjection!.pages.find((entry) => entry.body.pageId === page.pageId)!;
                  return { id: row.id, input: { expectedLockVersion: row.lockVersion, schemaVersion: 1, body: page } };
                }),
                ...(questTransitions.length ? { questTransitions } : {}),
              },
            });
            return flowBookProjectionToSnapshot(
              await remote.book(baseline.compositionId, baseline.page?.body.pageId),
              await remote.quests(baseline.compositionId),
            );
          },
          move: async (nodeId, source, destination, questTransitions) => {
            const plan = flowNodeMoveInput(nodeId, source, destination);
            if (!questTransitions?.length && source.book) {
              await operations.current.executeBatch(source.compositionId, {
                expectedBookRevision: source.book.lockVersion,
                pages: [source, destination].map((snapshot) => ({
                  pageId: snapshot.page!.body.pageId,
                  expectedPageRevision: snapshot.page!.lockVersion,
                  commands: pageNodeCommandsBetween(
                    snapshot.page!.body,
                    plan.updateComponents.find((entry) => entry.id === snapshot.page!.id)!.input.body as BookPageBody,
                  ),
                })),
              });
            } else
              await operations.current.mutation.mutateAsync({
                compositionId: source.compositionId,
                input: { ...plan, ...(questTransitions?.length ? { questTransitions } : {}) },
              });
            const quests = await remote.quests(source.compositionId);
            const snapshots = await Promise.all(
              [source, destination].map(async (snapshot) =>
                flowBookProjectionToSnapshot(
                  await remote.book(snapshot.compositionId, snapshot.page!.body.pageId),
                  quests,
                ),
              ),
            );
            return [snapshots[0], snapshots[1]];
          },
          load: async (explicitPageId) => {
            if (!compositionId) throw new FlowBookSessionError("compositionNotFound", "Composition not found.");
            const selectedPageId =
              explicitPageId === undefined ? requestedPageId.current : (explicitPageId ?? undefined);
            return flowBookProjectionToSnapshot(
              await remote.book(compositionId, selectedPageId),
              await remote.quests(compositionId),
            );
          },
          save: async (book, page, baseline, membership) => {
            let selectedPageId = page?.pageId ?? book.pages[0]?.id;
            const organization =
              membership.save === "book" &&
              !membership.createdStoryComponents?.length &&
              !membership.questTransitions?.length
                ? bookEditCommands(baseline, book, membership.createdPages, membership.deletedPages)
                : null;
            if (organization) {
              const result = await operations.current.executeBatch(baseline.compositionId, organization);
              selectedPageId =
                result.createdPages?.find((entry) => entry.temporaryId === selectedPageId)?.pageId ?? selectedPageId;
            } else if (
              membership.save === "page" &&
              page &&
              baseline.page &&
              baseline.book &&
              !membership.createdStoryComponents?.length &&
              !membership.questTransitions?.length
            ) {
              const commands = pageDraftAllocationCommands(baseline.page.body, page);
              if (commands.length) {
                const payload = {
                  pageId: page.pageId,
                  expectedPageRevision: baseline.page.lockVersion,
                  expectedBookRevision: baseline.book.lockVersion,
                  commands,
                };
                const key = canonicalJson({ compositionId: baseline.compositionId, ...payload });
                if (pendingCommands.current?.key !== key)
                  pendingCommands.current = { key, input: { requestId: crypto.randomUUID(), ...payload } };
                await operations.current.nodeMutation.mutateAsync({
                  compositionId: baseline.compositionId,
                  input: pendingCommands.current.input,
                });
              }
            } else {
              const saves = flowBookSaveInputs(baseline, book, page, {
                ...(membership.save === "book"
                  ? {
                      save: "book" as const,
                      createdPages: membership.createdPages,
                      deletedPages: membership.deletedPages,
                      renamedPageIds: membership.renamedPageIds,
                    }
                  : {}),
                createComponents: membership.createdStoryComponents,
              });
              for (const input of saves) {
                await operations.current.mutation.mutateAsync({
                  compositionId: baseline.compositionId,
                  input: {
                    ...input,
                    ...(membership.questTransitions?.length ? { questTransitions: membership.questTransitions } : {}),
                  },
                });
              }
            }
            return flowBookProjectionToSnapshot(
              await remote.book(baseline.compositionId, selectedPageId),
              await remote.quests(baseline.compositionId),
            );
          },
        },
      }),
    [compositionId, remote],
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  useEffect(() => {
    if (projection.data && questProjection.data)
      session.acceptRemote(flowBookProjectionToSnapshot(projection.data, questProjection.data));
  }, [projection.data, questProjection.data, session]);

  return {
    session,
    state,
    loading: composition.isLoading || projection.isLoading || questProjection.isLoading,
    loadError: (projection.isError || questProjection.isError) && !state.snapshot,
    selectionError: !!pageId && pageId !== stagedPageId && projection.isError,
    loadingSelection: !!pageId && !state.dirty && state.page?.pageId !== pageId && projection.isFetching,
  };
}
