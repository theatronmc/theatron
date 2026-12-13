/**
 * Every preset skin key a captured body names, at any depth: the `skinSource` preset form and the
 * `theatron:npc.skin.preset` property.
 */
export function presetKeysIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(presetKeysIn);
  if (!value || typeof value !== "object") return [];
  const row = value as Record<string, unknown>;
  const keys: string[] = [];
  if (row.type === "preset" && typeof row.presetKey === "string") keys.push(row.presetKey);
  const property = row["theatron:npc.skin.preset"];
  if (property && typeof property === "object") {
    const propertyValue = (property as Record<string, unknown>).value;
    if (propertyValue && typeof propertyValue === "object") {
      const key = (propertyValue as Record<string, unknown>).key;
      if (typeof key === "string") keys.push(key);
    }
  }
  return [...keys, ...Object.values(row).flatMap(presetKeysIn)];
}
