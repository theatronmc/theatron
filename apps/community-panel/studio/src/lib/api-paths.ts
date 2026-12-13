export type QueryParams = Record<string, string | number | boolean | undefined | null>;

/** `?a=1&b=2` from the params that carry a value; "" when none do. */
export function toSearch(params?: QueryParams): string {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

/** An explicit tenant ID selects a resource path without changing the session. */
export function scopedPath(resource: string, tenantId?: string): string {
  return tenantId
    ? `/api/tenants/${tenantId}/${resource}`
    : `/api/tenants/${resource}`;
}

/**
 * Members are addressed as `current/members` inside your own tenant frame, and as
 * `:tenantId/members` by a platform operator working on a named tenant.
 */
export function membersPath(tenantId?: string, userId?: string): string {
  const base = tenantId
    ? `/api/tenants/${tenantId}/members`
    : `/api/tenants/current/members`;
  return userId ? `${base}/${userId}` : base;
}
