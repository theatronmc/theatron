"use client";

import { useState } from "react";
import type { PendingNavigation } from "./use-quest-draft-session";

/** Holds a navigation that would drop unsaved edits until the author confirms the discard. */
export function useQuestNavigationGuard({
  dirty,
  perform,
}: {
  dirty: boolean;
  perform: (navigation: PendingNavigation) => void;
}) {
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pending, setPending] = useState<PendingNavigation | null>(null);

  return {
    discardOpen,
    setDiscardOpen,
    request: (navigation: PendingNavigation) => {
      if (!dirty) {
        perform(navigation);
        return;
      }
      setPending(navigation);
      setDiscardOpen(true);
    },
    confirmDiscard: () => {
      if (pending) perform(pending);
      setPending(null);
    },
  };
}
