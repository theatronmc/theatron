/**
 * Canonicalises a CLIENT-SUPPLIED tenant id (the `X-Tenant-Id` header) to a lowercase
 * uuid, or `null` when it is absent, blank or malformed.
 *
 * This runs BEFORE the value ever reaches Postgres. Without it a header like
 * `X-Tenant-Id: ' OR 1=1` reaches the driver as an invalid uuid literal (SQLSTATE
 * 22P02), surfaces as a 500 with a logged stack trace, and hands an unauthenticated
 * caller both an error oracle and a cheap log-flood. Ported from the reference's
 * `parseMerchantId`.
 *
 * Strict shape on purpose: `8-4-4-4-12` hex only. A loose `[0-9a-f-]{36}` pattern
 * accepts `------------------------------------`, which Postgres also rejects.
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseTenantId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!UUID_PATTERN.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

/**
 * True when the caller sent SOMETHING in the header that is not a usable tenant id —
 * i.e. a non-blank value that `parseTenantId` refused. The middleware answers those with
 * a 400 rather than silently ignoring them: silently ignoring a typo'd tenant id would
 * serve the caller a DIFFERENT tenant's data than they asked for.
 */
export function isMalformedTenantId(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  if (raw.trim() === "") return false;
  return parseTenantId(raw) === null;
}
