import { isRecord } from "../is-record";
export type ExternalItemDialect = "nexo" | "oraxen";

export interface ExternalItemSource {
  dialect: ExternalItemDialect;
  sourceId: string;
  fields: Record<string, unknown>;
  inherited: string[];
}

export { isRecord };

/**
 * Resolves `template` and `injectId` by plain object merge, inside the file only: an item's own keys
 * win over its template's; nested maps merge one level per key so `Pack` or `Mechanics` of the
 * template survive beside the item's own. Cycles and unknown templates leave the item as written.
 */
export function mergeTemplates(
  items: Record<string, Record<string, unknown>>,
): Map<string, { fields: Record<string, unknown>; inherited: string[] }> {
  const resolved = new Map<string, { fields: Record<string, unknown>; inherited: string[] }>();
  const resolve = (id: string, seen: Set<string>): { fields: Record<string, unknown>; inherited: string[] } => {
    const cached = resolved.get(id);
    if (cached) return cached;
    const own = items[id] ?? {};
    const templateId = [own.template, own.injectId].find((candidate) => typeof candidate === "string");
    if (!templateId || seen.has(templateId) || !items[templateId]) {
      const result = { fields: { ...own }, inherited: [] };
      resolved.set(id, result);
      return result;
    }
    const parent = resolve(templateId, new Set([...seen, id]));
    const fields: Record<string, unknown> = {};
    const inherited: string[] = [];
    for (const [key, value] of Object.entries(parent.fields)) {
      if (key === "template" || key === "injectId" || key === "injectable") continue;
      fields[key] = value;
      inherited.push(key);
    }
    for (const [key, value] of Object.entries(own)) {
      const base = fields[key];
      fields[key] = isRecord(base) && isRecord(value) ? { ...base, ...value } : value;
      const index = inherited.indexOf(key);
      if (index >= 0) inherited.splice(index, 1);
    }
    const result = { fields, inherited };
    resolved.set(id, result);
    return result;
  };
  for (const id of Object.keys(items)) resolve(id, new Set());
  return resolved;
}

export function externalItemsOf(parsed: unknown, dialect: ExternalItemDialect): ExternalItemSource[] {
  if (!isRecord(parsed)) return [];
  const items: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(parsed)) if (key && isRecord(value)) items[key] = value;
  const merged = mergeTemplates(items);
  return Object.entries(items)
    .filter(([, fields]) => fields.injectable !== true)
    .flatMap(([id]) => {
      const resolved = merged.get(id);
      return resolved ? [{ dialect, sourceId: id, fields: resolved.fields, inherited: resolved.inherited }] : [];
    });
}
