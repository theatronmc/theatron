import { NPC_APPEARANCE_SCALE_PROPERTY, canonicalNpcScale, parseNpcScale } from "@apeyron-engineering/shared-types";

export function npcScalePropertyIsValid(properties: Record<string, unknown> | undefined): boolean {
  const property = properties?.[NPC_APPEARANCE_SCALE_PROPERTY];
  if (property === undefined) return true;
  return isObjectProperty(property) && parseNpcScale(property.value).valid;
}

export function normalizeNpcScaleProperties<T extends Record<string, unknown>>(properties: T): T {
  const property = properties[NPC_APPEARANCE_SCALE_PROPERTY];
  if (!isObjectProperty(property)) return properties;
  const value = canonicalNpcScale(property.value);
  if (!value) return properties;
  return {
    ...properties,
    [NPC_APPEARANCE_SCALE_PROPERTY]: { ...property, value },
  } as T;
}

function isObjectProperty(value: unknown): value is { type: "object"; value: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).type === "object"
  );
}
