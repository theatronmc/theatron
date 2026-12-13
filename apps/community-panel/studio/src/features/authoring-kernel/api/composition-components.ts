"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CompositionComponentDetail, CreateCompositionComponentInput, UpdateCompositionComponentInput } from "@apeyron-engineering/shared-types";
import { useApi, type Api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { type MutationConfig, andThen } from "@/lib/react-query";
import { invalidateAuthoringWrite } from "./invalidate";

export type CreateCompositionComponentVariables = { compositionId: string; input: CreateCompositionComponentInput };

export const createCompositionComponent = (api: Api, { compositionId, input }: CreateCompositionComponentVariables) =>
  api.post<CompositionComponentDetail>(`/api/tenants/authoring/compositions/${compositionId}/components`, input);

export function useCreateCompositionComponent(config?: MutationConfig<typeof createCompositionComponent>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(
      (_res, vars) =>
        invalidateAuthoringWrite(queryClient, queryKeys.composition.components(vars.compositionId)),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: CreateCompositionComponentVariables) => createCompositionComponent(api, variables),
  });
}

export type DeleteCompositionComponentVariables = { id: string; compositionId: string };

export const deleteCompositionComponent = (api: Api, { id }: DeleteCompositionComponentVariables) =>
  api.delete<CompositionComponentDetail>(`/api/tenants/authoring/components/${id}`);

export function useDeleteCompositionComponent(config?: MutationConfig<typeof deleteCompositionComponent>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(
      (_res, vars) =>
        invalidateAuthoringWrite(queryClient, queryKeys.composition.components(vars.compositionId)),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: DeleteCompositionComponentVariables) => deleteCompositionComponent(api, variables),
  });
}

export type UpdateCompositionComponentVariables = {
  id: string;
  compositionId: string;
  input: UpdateCompositionComponentInput;
};

export const updateCompositionComponent = (api: Api, { id, input }: UpdateCompositionComponentVariables) =>
  api.patch<CompositionComponentDetail>(`/api/tenants/authoring/components/${id}`, input);

export function useUpdateCompositionComponent(config?: MutationConfig<typeof updateCompositionComponent>) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { onSuccess, ...rest } = config ?? {};
  return useMutation({
    meta: { silentError: true },
    onSuccess: andThen(
      (_res, vars) =>
        invalidateAuthoringWrite(queryClient, queryKeys.composition.components(vars.compositionId)),
      onSuccess,
    ),
    ...rest,
    mutationFn: (variables: UpdateCompositionComponentVariables) => updateCompositionComponent(api, variables),
  });
}
