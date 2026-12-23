import type { ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";

export const settingObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export function emptySetting(schema: ExtensionSchemaNode | undefined): unknown {
  if (schema?.kind === "object") return {};
  return schema?.kind === "list" ? [] : null;
}

export function withSetting(settings: Record<string, unknown>, key: string, next: unknown): Record<string, unknown> {
  const updated = { ...settings, [key]: next };
  if (next === undefined) delete updated[key];
  return updated;
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function isUnsupportedSetting(
  schema: ExtensionSchemaNode,
  value: unknown,
  nodes: ReadonlyMap<string, ExtensionSchemaNode>,
): boolean {
  const unset = value === null || value === undefined;
  switch (schema.kind) {
    case "object":
      return !unset && settingObject(value) === null;
    case "list":
      return !nodes.has(schema.items) || (!unset && (!Array.isArray(value) || value.length > schema.maxItems));
    case "choice": {
      const choice = settingObject(value);
      const known = schema.variants.some((variant) => variant.key === choice?.tag);
      return !unset && (!choice || !known || !hasOnlyKeys(choice, ["tag", "value"]));
    }
    case "reference": {
      const reference = settingObject(value);
      const identified = reference?.kind === schema.target && typeof reference.key === "string";
      return !unset && (!identified || !hasOnlyKeys(reference, ["kind", "key"]));
    }
    case "enum":
      return !unset && (typeof value !== "string" || !schema.values.includes(value));
    case "integer":
      return !unset && typeof value !== "string" && !Number.isSafeInteger(value);
    case "decimal":
    case "string":
      return !unset && typeof value !== "string";
    case "boolean":
      return !unset && typeof value !== "boolean";
    default:
      return true;
  }
}
