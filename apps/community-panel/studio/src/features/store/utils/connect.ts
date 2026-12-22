import type { useStoreLinkActions } from "@/api/store";

export function connectToStore(start: ReturnType<typeof useStoreLinkActions>["start"]) {
  start.mutate(undefined, {
    onSuccess: (next) => {
      if (next.state === "pending") window.location.assign(next.approveUrl);
    },
  });
}
