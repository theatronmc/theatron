export function tenantAssetKey(tenantId: string, hash: string): string {
  return `tenants/${tenantId}/assets/${hash}`;
}
