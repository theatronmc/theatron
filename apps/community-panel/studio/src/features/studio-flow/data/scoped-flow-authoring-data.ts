import { ApiError } from "@/lib/api-client";
export { useScopedFlowAuthoringProjection } from "@/features/studio-flow/api/get-scoped-flow-authoring-projection";
export { useSaveCompositionUnit } from "@/features/authoring-kernel/api/save-composition-unit";
export { useServerComposition } from "@/features/authoring-kernel/api/server-composition";

export function isScopedFlowNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
