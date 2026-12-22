/** Where a tenant's asset bytes live: the upload path, and every copy into a tenant. */
export function tenantAssetKey(tenantId: string, hash: string): string {
  return `tenants/${tenantId}/assets/${hash}`;
}
