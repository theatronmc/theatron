export const GENERIC_ERROR = "Something went wrong. Try again.";
export const UNREACHABLE_ERROR = "Can't reach the server. Check your connection and try again.";

/** What `fetch` throws when no response came back: Chrome, Firefox, Safari and Node word it differently. */
const NETWORK_FAILURE = /failed to fetch|networkerror|load failed|fetch failed|network request failed/i;

export function errorMessage(error: unknown, fallback: string = GENERIC_ERROR, unreachable?: string): string {
  if (unreachable && error instanceof TypeError && NETWORK_FAILURE.test(error.message)) return unreachable;
  if (error instanceof Error) return error.message || fallback;
  return fallback;
}
