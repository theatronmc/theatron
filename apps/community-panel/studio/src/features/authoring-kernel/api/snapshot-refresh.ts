import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { invalidateCompositionSaveCaches } from "./invalidate";

const refreshedSnapshots = new WeakSet<object>();

export function didCompositionSnapshotRefreshSucceed(result: object): boolean {
  return refreshedSnapshots.has(result);
}

export function markCompositionSnapshotRefreshed(result: object): void {
  refreshedSnapshots.add(result);
}

export async function invalidateCompositionSaveCachesBestEffort(
  queryClient: QueryClient,
  compositionId: string,
): Promise<boolean> {
  try {
    await invalidateCompositionSaveCaches(queryClient, compositionId);
    return true;
  } catch {
    return false;
  }
}

export async function refreshCompositionAfterWrite(
  queryClient: QueryClient,
  compositionId: string,
  result: object,
): Promise<void> {
  const key = queryKeys.composition.snapshot(compositionId);
  const previousCount = queryClient.getQueryState(key)?.dataUpdateCount ?? 0;
  if (!(await invalidateCompositionSaveCachesBestEffort(queryClient, compositionId))) return;
  const refreshed = queryClient.getQueryState(key);
  if (refreshed?.status === "success" && refreshed.dataUpdateCount > previousCount) {
    markCompositionSnapshotRefreshed(result);
  }
}
