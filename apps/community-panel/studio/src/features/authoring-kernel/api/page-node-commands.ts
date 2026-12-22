"use client";

import { useMutation, useQueryClient, type QueryClient, type UseMutationOptions } from "@tanstack/react-query";
import type {
  PageNodeCommandBatchRequest,
  PageNodeCommandBatchResult,
  PageNodeCommandRequest,
  PageNodeCommandResult,
} from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { andThen, type MutationConfig } from "@/lib/react-query";
import { invalidateCompositionSaveCaches } from "./invalidate";
import { refreshCompositionAfterWrite } from "./snapshot-refresh";

type Variables = { compositionId: string; input: PageNodeCommandRequest };

export const executePageNodeCommands = (api: Api, { compositionId, input }: Variables) =>
  api.post<PageNodeCommandResult>(`/api/tenants/authoring/compositions/${compositionId}/node-commands`, input);

export function executePageNodeCommandsMutationOptions(
  api: Api,
  queryClient: QueryClient,
): UseMutationOptions<PageNodeCommandResult, Error, Variables> {
  return {
    meta: { silentError: true },
    mutationFn: (variables) => executePageNodeCommands(api, variables),
    onSuccess: async (_result, { compositionId }) => {
      try {
        await invalidateCompositionSaveCaches(queryClient, compositionId);
      } catch {
        // A projection refresh can fail after the commands have committed.
      }
    },
  };
}

export function useExecutePageNodeCommands(config?: MutationConfig<typeof executePageNodeCommands>) {
  const options = executePageNodeCommandsMutationOptions(useApi(), useQueryClient());
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}

type BatchVariables = { compositionId: string; input: PageNodeCommandBatchRequest };

export const executePageNodeCommandBatch = (api: Api, { compositionId, input }: BatchVariables) =>
  api.post<PageNodeCommandBatchResult>(
    `/api/tenants/authoring/compositions/${compositionId}/node-command-batches`,
    input,
  );

export function executePageNodeCommandBatchMutationOptions(
  api: Api,
  queryClient: QueryClient,
): UseMutationOptions<PageNodeCommandBatchResult, Error, BatchVariables> {
  return {
    meta: { silentError: true },
    mutationFn: (variables) => executePageNodeCommandBatch(api, variables),
    onSuccess: (result, { compositionId }) => refreshCompositionAfterWrite(queryClient, compositionId, result),
  };
}

export function useExecutePageNodeCommandBatch(config?: MutationConfig<typeof executePageNodeCommandBatch>) {
  const options = executePageNodeCommandBatchMutationOptions(useApi(), useQueryClient());
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({ ...options, onSuccess: andThen(options.onSuccess, onSuccess), ...rest });
}
