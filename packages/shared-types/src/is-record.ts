/** A plain object — not null, not an array: the one record guard of the item sprints' shared code. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
