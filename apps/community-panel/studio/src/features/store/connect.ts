import type { useStoreLinkActions } from "@/api/store";

/**
 * Starts a link and sends the browser to the store's approval page: Connect in the store's header
 * and in a product's details alike. A failure is the caller's to show, through `onError`.
 */
export function connectToStore(start: ReturnType<typeof useStoreLinkActions>["start"], onError?: (error: Error) => void) {
  start.mutate(undefined, {
    onError,
    onSuccess: (next) => {
      if (next.state === "pending") window.location.assign(next.approveUrl);
    },
  });
}
