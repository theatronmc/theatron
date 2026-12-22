import { isRecord } from "../is-record";
/**
 * The dialect-neutral record the converter reads: one per item in a Nexo or Oraxen file, with its
 * `template` / `injectId` already merged by plain object merge. Nothing here has been evaluated:
 * the fields are the YAML's own maps, and the converter decides key by key what they become.
 */
export type ExternalItemDialect = "nexo" | "oraxen";

export interface ExternalItemSource {
  dialect: ExternalItemDialect;
  /** The YAML key of the item. */
  sourceId: string;
  /** The merged item map, as the file spells it (`itemname`, `material`, `Pack`, `Mechanics`, …). */
  fields: Record<string, unknown>;
  /** Top-level keys the merge inherited from a template, so the report can say where they came from. */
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
    const templateId =
      typeof own.template === "string" ? own.template : typeof own.injectId === "string" ? own.injectId : undefined;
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

/** The items of a parsed file: every top-level map value keyed by a non-empty string, templates merged. */
export function externalItemsOf(parsed: unknown, dialect: ExternalItemDialect): ExternalItemSource[] {
  if (!isRecord(parsed)) return [];
  const items: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(parsed)) if (key && isRecord(value)) items[key] = value;
  const merged = mergeTemplates(items);
  return (
    Object.entries(items)
      // A template-only entry (`injectable: true`, or nothing but a template body) is not an item.
      .filter(([, fields]) => fields.injectable !== true)
      .map(([id]) => ({ dialect, sourceId: id, fields: merged.get(id)!.fields, inherited: merged.get(id)!.inherited }))
  );
}
