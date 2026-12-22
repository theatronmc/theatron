import type { ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";

export const settingObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Container shape only. No semantic default is materialized until the author requests it. */
export function emptySetting(schema: ExtensionSchemaNode | undefined): unknown {
  if (schema?.kind === "object") return {};
  return schema?.kind === "list" ? [] : null;
}
