export const defaultStoreUrl = "https://engine.theatronmc.com";

export function storeAddress(host: NodeJS.ProcessEnv = process.env): string {
  return host.COMMUNITY_STORE_URL ?? defaultStoreUrl;
}
