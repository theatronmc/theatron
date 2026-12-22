/** The store a development installation buys from unless the host says otherwise. */
export const defaultStoreUrl = "https://engine.theatronmc.com";

/**
 * The engine's `COMMUNITY_STORE_URL` for local development: the host's value when it is defined
 * (an empty value keeps the store off), otherwise the default.
 */
export function storeAddress(host: NodeJS.ProcessEnv = process.env): string {
  return host.COMMUNITY_STORE_URL ?? defaultStoreUrl;
}
