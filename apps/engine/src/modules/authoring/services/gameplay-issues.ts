const PUBLICATION_ONLY_CODES = new Set([
  "target-registry-unavailable",
  "target-registry-constraint-unavailable",
  "dependency",
]);
const GAMEPLAY_FIELD = /^(?:capabilities|recipes|persistentData|mechanics)(?:\.|$)/;

export function gameplayIssues<T extends { path: string; code: string }>(issues: readonly T[], key: string): T[] {
  return issues.flatMap((entry) => {
    if (PUBLICATION_ONLY_CODES.has(entry.code)) return [];
    const prefix = ["items.0.", `items.${key}.`].find((candidate) => entry.path.startsWith(candidate));
    if (!prefix) return [entry];
    const relative = entry.path.slice(prefix.length).replace(/^body\./, "");
    return GAMEPLAY_FIELD.test(relative) ? [{ ...entry, path: relative }] : [];
  });
}
