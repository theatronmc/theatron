/**
 * Retries a CORS image load once after replacing the browser's cached copy of the URL.
 *
 * The public bucket serves objects as `immutable` for a year and sends `Access-Control-Allow-Origin`
 * and `Vary: Origin` only to a request that carries an Origin. A copy cached by a plain `<img>`
 * (or before the app origin was allowed, 2026-09-26) has neither, so every later `crossOrigin`
 * load — the WebGL skin viewers — reuses it and fails CORS for a year. OVH refuses any extra query
 * parameter on an anonymous GET, so the URL cannot be cache-busted: a `cache: "reload"` fetch
 * bypasses the entry and stores the fresh CORS response in its place, then the load is retried.
 */
export async function withCorsCacheRepair<T>(url: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!/^https?:\/\//i.test(url)) throw error;
    try {
      // `same-origin` credentials match `crossOrigin="anonymous"`, so the repaired entry is the one
      // the image load reads.
      const response = await fetch(url, { mode: "cors", cache: "reload", credentials: "same-origin" });
      if (!response.ok) throw error;
    } catch {
      throw error;
    }
    return load();
  }
}
