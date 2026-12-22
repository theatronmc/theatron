import type { PermissionContext, PermissionMetaValue } from "@apeyron-engineering/shared-types";

export function parseContexts(value: string): PermissionContext[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf("=");
      return { key: at < 0 ? part : part.slice(0, at), value: at < 0 ? "" : part.slice(at + 1) };
    });
}

export function formatContexts(contexts: PermissionContext[]): string {
  return contexts.map((context) => `${context.key}=${context.value}`).join(", ");
}

export function effectiveMetaValue(values: PermissionMetaValue[]): PermissionMetaValue | null {
  return [...values].sort((a, b) => b.priority - a.priority)[0] ?? null;
}
