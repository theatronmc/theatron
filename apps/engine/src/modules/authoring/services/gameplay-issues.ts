/** Refusals only a publication can decide: the exact target's registries and the other captured Items. */
const PUBLICATION_ONLY_CODES = new Set([
  "target-registry-unavailable",
  "target-registry-constraint-unavailable",
  "dependency",
]);
const GAMEPLAY_FIELD = /^(?:capabilities|recipes|persistentData|mechanics)(?:\.|$)/;

/**
 * The projection's refusals of one Item that its save repeats: those on its gameplay fields, with paths made relative to the
 * Item document, and any whose path names no field of the Item, kept as they are, so a path the projection spells differently
 * refuses the save instead of being dropped. Publication-only codes and the Item's other fields stay with publication.
 */
export function gameplayIssues<T extends { path: string; code: string }>(issues: readonly T[], key: string): T[] {
  return issues.flatMap((entry) => {
    if (PUBLICATION_ONLY_CODES.has(entry.code)) return [];
    const prefix = ["items.0.", `items.${key}.`].find((candidate) => entry.path.startsWith(candidate));
    if (!prefix) return [entry];
    const relative = entry.path.slice(prefix.length).replace(/^body\./, "");
    return GAMEPLAY_FIELD.test(relative) ? [{ ...entry, path: relative }] : [];
  });
}
