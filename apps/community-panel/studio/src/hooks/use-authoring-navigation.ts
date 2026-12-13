"use client";

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";

/** Programmatic counterpart to GuardedLink. */
export function useAuthoringNavigation() {
  const router = useRouter();
  const { requestTransition } = useServerNavigationGuard();

  const push = useCallback(
    (href: string) => requestTransition(() => router.push(href)),
    [requestTransition, router],
  );
  const replace = useCallback(
    (href: string) => requestTransition(() => router.replace(href)),
    [requestTransition, router],
  );
  const back = useCallback(
    (fallbackHref: string) =>
      requestTransition(
        () => {
          if (window.history.length > 1) router.back();
          else router.push(fallbackHref);
        },
        { allowNextHistoryTraversal: window.history.length > 1 },
      ),
    [requestTransition, router],
  );

  return useMemo(() => ({ back, push, replace }), [back, push, replace]);
}
