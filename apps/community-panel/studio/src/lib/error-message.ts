export const GENERIC_ERROR = "Something went wrong. Try again.";
export const UNREACHABLE_ERROR = "Can't reach the server. Check your connection and try again.";

/** What `fetch` throws when no response came back: Chrome, Firefox, Safari and Node word it differently. */
const NETWORK_FAILURE = /failed to fetch|networkerror|load failed|fetch failed|network request failed/i;

/**
 * The one sentence a person reads for a thrown value. An `ApiError` is an `Error` whose message
 * is already the engine's (`apiFetch` unwraps the envelope); any other error keeps its message, and
 * a non-error gets `fallback`. With `unreachable`, a `fetch` that never got an answer says that
 * sentence instead of the browser's: the global toast passes it in the Interface Language.
 */
export function errorMessage(error: unknown, fallback: string = GENERIC_ERROR, unreachable?: string): string {
  if (unreachable && error instanceof TypeError && NETWORK_FAILURE.test(error.message)) return unreachable;
  if (error instanceof Error) return error.message || fallback;
  return fallback;
}
