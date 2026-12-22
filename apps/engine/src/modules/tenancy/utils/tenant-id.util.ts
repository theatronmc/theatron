const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseTenantId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!UUID_PATTERN.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function isMalformedTenantId(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  if (raw.trim() === "") return false;
  return parseTenantId(raw) === null;
}
