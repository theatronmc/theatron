"use client";

import { useEffect, useRef } from "react";
import { storeFailure, type useStoreLinkActions } from "@/api/store";
import { useLatestCallback } from "@/hooks/use-latest-callback";

type Actions = ReturnType<typeof useStoreLinkActions>;

export const STORE_LINK_POLL = {
  every: 15_000,
  gap: 5_000,
  most: 120_000,
  grace: 10_000,
} as const;

export function usePollWhilePending(active: boolean, actions: Actions, lastCheck: number) {
  const ticket = useLatestCallback(() => actions.ticket());
  const settleChecked = useLatestCallback((...args: Parameters<Actions["settleChecked"]>) =>
    actions.settleChecked(...args),
  );
  const quietUntil = useRef(0);
  const restart = useRef<(() => void) | null>(null);
  const poll = actions.poll.mutateAsync;

  useEffect(() => {
    if (!active) return;
    const { every, gap, most, grace } = STORE_LINK_POLL;
    let disposed = false;
    let inFlight = false;
    let delay: number = every;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = (wait: number, quiet: number, confirming = false) => {
      quietUntil.current = Date.now() + quiet;
      clearTimeout(timer);
      timer = setTimeout(() => run(confirming), wait);
    };
    const run = (confirming = false) => {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      if (!confirming && Date.now() < quietUntil.current) return;
      inFlight = true;
      const since = ticket();
      poll()
        .then(
          (view) => {
            if (!confirming && view.state === "pending" && view.approved) {
              if (!disposed) next(grace, grace, true);
              return;
            }
            settleChecked(view, since);
            delay = every;
            if (!disposed) next(delay, gap);
          },
          (error: unknown) => {
            const limited = storeFailure(error) === "RATE_LIMITED";
            delay = limited ? most : Math.min(delay * 2, most);
            if (!disposed) next(delay, limited ? most : gap);
          },
        )
        .finally(() => (inFlight = false));
    };
    restart.current = () => next(every, gap);
    const onVisible = () => {
      if (document.visibilityState !== "hidden") run();
    };
    const onFocus = () => run();
    timer = setTimeout(run, Math.max(every, quietUntil.current - Date.now()));
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      restart.current = null;
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, poll, ticket, settleChecked]);

  useEffect(() => {
    if (!lastCheck) return;
    quietUntil.current = Date.now() + STORE_LINK_POLL.gap;
    restart.current?.();
  }, [lastCheck]);
}
