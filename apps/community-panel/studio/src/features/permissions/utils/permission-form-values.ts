import type { PermissionContext } from "@apeyron-engineering/shared-types";

export function formatContexts(contexts: PermissionContext[]): string {
  return contexts.map((context) => `${context.key}=${context.value}`).join(", ");
}
