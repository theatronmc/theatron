import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { invalidateCompositionSaveCaches } from "./invalidate";

const refreshedSnapshots = new WeakSet<object>();

/** Whether the write that returned `result` also refetched the aggregate snapshot successfully. */
export function didCompositionSnapshotRefreshSucceed(result: object): boolean {
  return refreshedSnapshots.has(result);
}

export function markCompositionSnapshotRefreshed(result: object): void {
  refreshedSnapshots.add(result);
}

export async function refreshCompositionAfterWrite(
  queryClient: QueryClient,
  compositionId: string,
  result: object,
): Promise<void> {
  const key = queryKeys.composition.snapshot(compositionId);
  const previousCount = queryClient.getQueryState(key)?.dataUpdateCount ?? 0;
  try {
    await invalidateCompositionSaveCaches(queryClient, compositionId);
    const refreshed = queryClient.getQueryState(key);
    if (refreshed?.status === "success" && refreshed.dataUpdateCount > previousCount) {
      markCompositionSnapshotRefreshed(result);
    }
  } catch {
    // Keep the accepted write successful so the session can recover the snapshot separately.
  }
}
