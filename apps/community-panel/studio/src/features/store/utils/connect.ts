import type { useStoreLinkActions } from "@/api/store";

/**
 * Starts a link and sends the browser to the store's approval page: Connect in the store's header
 * and in a product's details alike. A failure stays on `start` for the caller to show.
 */
export function connectToStore(start: ReturnType<typeof useStoreLinkActions>["start"]) {
  start.mutate(undefined, {
    onSuccess: (next) => {
      if (next.state === "pending") window.location.assign(next.approveUrl);
    },
  });
}
