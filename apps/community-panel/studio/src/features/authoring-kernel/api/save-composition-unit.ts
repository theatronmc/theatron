"use client";

import { useMutation, useQueryClient, type QueryClient, type UseMutationOptions } from "@tanstack/react-query";
import type { CompositionSaveUnitResult } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import type { CompositionSaveUnitInput } from "@/features/authoring-kernel/types/save-unit-contract";
import { refreshCompositionAfterWrite } from "./snapshot-refresh";
import type { MutationConfig } from "@/lib/react-query";

export type CompositionSaveUnitVariables = {
  compositionId: string;
  input: CompositionSaveUnitInput;
};

type CompositionSaveUnitMutationOpts = MutationConfig<typeof saveCompositionUnit>;

export const saveCompositionUnit = (api: Api, { compositionId, input }: CompositionSaveUnitVariables) =>
  api.post<CompositionSaveUnitResult>(`/api/tenants/authoring/compositions/${compositionId}/save-unit`, {
    unit: input.unit,
    ...(input.questTransitions ? { questTransitions: input.questTransitions } : {}),
    createComponents: input.createComponents,
    updateComponents: input.updateComponents.map(({ id, input: operation }) => ({ id, ...operation })),
    deleteComponents: input.deleteComponents,
    createPlacements: input.createPlacements,
    updatePlacements: input.updatePlacements.map(({ id, input: operation }) => ({ id, ...operation })),
    deletePlacements: input.deletePlacements,
  });

export function saveCompositionUnitMutationOptions(
  api: Api,
  queryClient: QueryClient,
  options?: CompositionSaveUnitMutationOpts,
): UseMutationOptions<CompositionSaveUnitResult, Error, CompositionSaveUnitVariables> {
  const { onSuccess: callerOnSuccess, ...mutationOptions } = options ?? {};
  const onSuccess: NonNullable<
    UseMutationOptions<CompositionSaveUnitResult, Error, CompositionSaveUnitVariables>["onSuccess"]
  > = async (result, variables, onMutateResult, context) => {
    await refreshCompositionAfterWrite(queryClient, variables.compositionId, result);
    await callerOnSuccess?.(result, variables, onMutateResult, context);
  };

  return {
    ...mutationOptions,
    mutationFn: (variables) => saveCompositionUnit(api, variables),
    onSuccess,
  };
}

export function useSaveCompositionUnit(config?: CompositionSaveUnitMutationOpts) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    ...saveCompositionUnitMutationOptions(api, queryClient, config),
    meta: { silentError: true },
  });
}
