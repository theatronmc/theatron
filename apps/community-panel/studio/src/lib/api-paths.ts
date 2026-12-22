export type QueryParams = Record<string, string | number | boolean | undefined | null>;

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

export function scopedPath(resource: string, tenantId?: string): string {
  return tenantId ? `/api/tenants/${tenantId}/${resource}` : `/api/tenants/${resource}`;
}

export function membersPath(tenantId?: string, userId?: string): string {
  const base = tenantId ? `/api/tenants/${tenantId}/members` : `/api/tenants/current/members`;
  return userId ? `${base}/${userId}` : base;
}
