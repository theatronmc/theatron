export const serverExtensionsPath = (serverId: string) =>
  `/api/tenants/servers/${encodeURIComponent(serverId)}/extensions`;
