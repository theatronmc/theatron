import type { useStoreLinkActions } from "@/api/store";

export function connectToStore(
  start: ReturnType<typeof useStoreLinkActions>["start"],
  onError?: (error: Error) => void,
) {
  start.mutate(undefined, {
    onError,
    onSuccess: (next) => {
      if (next.state === "pending") window.location.assign(next.approveUrl);
    },
  });
}
