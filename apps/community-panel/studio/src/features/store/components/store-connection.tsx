"use client";

import { useEffect, useRef, useState } from "react";
import type { StoreLinkCompletion } from "@apeyron-engineering/store-contract";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlert, ExternalLink, Info, Link2, RotateCcw, Unplug } from "lucide-react";
import { toast } from "sonner";
import type { StoreLibrary, StoreLinkView } from "@apeyron-engineering/store-contract";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";
import { storeFailure, useStoreLibrary, useStoreLink, useStoreLinkActions } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { connectToStore } from "../connect";
import { forgetLinkCodes, takeLinkCode } from "../link-code";

type Actions = ReturnType<typeof useStoreLinkActions>;
type Shown = Exclude<StoreLinkView, { state: "unavailable" }>;

/**
 * The workspace's link to its store, in the store's header: Connect for an administrator, the
 * wait for approval, and the linked workspace with Disconnect. A member sees the state only. When
 * the store sends the browser back, the query is dropped from the address at once, whoever is
 * looking; for an administrator with a pending link, the link is then finished (with the store's
 * code) or checked (after a decline, which carries no code) once. The code comes from the address
 * or, after a sign-in on the way, from the tab's session storage (`link-code.ts`). A link the store
 * approved whose code was lost can only start again, which the header offers. While a link waits
 * for approval, an administrator's page asks the engine again by itself (`usePollWhilePending`),
 * so there is nothing to press to find out. The header is its controls only: what a request
 * answers (a failure, a disconnect the store did not hear) is a notification, and how the link
 * stands is `StoreConnectionNotice`'s line under the header.
 */
export function StoreConnection({ storeName }: { storeName: string }) {
  const t = useTranslations("Store.link");
  const { isWorkspaceAdmin } = useAuthorization();
  const { link, library } = useLinkedLibrary();
  const actions = useStoreLinkActions();
  const { start, complete, check, disconnect } = actions;
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const returnedLink = params.get(LINK_RETURN_QUERY);
  const returnedCode = params.get(LINK_CODE_QUERY);
  // What the return address carried, kept here once it is gone from the address bar and history.
  const [returned, setReturned] = useState<{ linkId: string; code: string | null } | null>(null);
  const finished = useRef(false);

  // The kept code is taken once: a second effect run (Strict Mode) reads this, not the storage.
  const taken = useRef<{ linkId: string; code: string | null } | null>(null);

  useEffect(() => {
    if (returnedLink === null || returned) return;
    if (taken.current?.linkId !== returnedLink) {
      const kept = takeLinkCode(returnedLink);
      taken.current = { linkId: returnedLink, code: returnedCode ?? kept };
    }
    setReturned(taken.current);
    router.replace(pathname);
  }, [returnedLink, returnedCode, returned, router, pathname]);

  // A finished, ended or disconnected link needs no code any more.
  const state = link.data?.state;
  useEffect(() => {
    if (state === "linked" || state === "unlinked") forgetLinkCodes();
  }, [state]);

  useEffect(() => {
    if (!returned || !isWorkspaceAdmin || link.data?.state !== "pending" || finished.current) return;
    finished.current = true;
    if (returned.code) complete.mutate({ linkId: returned.linkId, code: returned.code } satisfies StoreLinkCompletion);
    else check.mutate();
  }, [returned, isWorkspaceAdmin, link.data?.state, complete, check]);

  const waiting = isWorkspaceAdmin && link.data?.state === "pending" && !link.data.approved;
  usePollWhilePending(waiting && !start.isPending && !complete.isPending && !disconnect.isPending, actions, check.submittedAt);

  // What a request answered is a notification: a failure, or a disconnect the store did not hear.
  // The page's own checks (`poll`) say nothing when they fail: the next one follows.
  const unheard = disconnect.data && !disconnect.data.revokedAtStore ? disconnect.data : null;
  useAnnounce([start.error, complete.error, check.error, disconnect.error, unheard], (item) =>
    item instanceof Error
      ? toast.error(t(storeFailure(item) === "RATE_LIMITED" ? "rateLimited" : "failed", { name: storeName }))
      : toast(t("disconnectedLocally", { name: storeName })),
  );
  if (!link.data || link.data.state === "unavailable") return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <LinkState
        state={link.data}
        refused={library.data?.link === "refused"}
        storeName={storeName}
        admin={isWorkspaceAdmin}
        actions={actions}
      />
    </div>
  );
}

/** The page's own checks of a link waiting for approval: their rhythm, in ms. */
export const STORE_LINK_POLL = {
  /** Between two checks while all is well; the count restarts after any check, the page's or not. */
  every: 15_000,
  /** The least time between two checks, whatever asks (the tab coming back included). */
  gap: 5_000,
  /** The longest wait: failures double the wait up to it, and a refusal for too many requests waits it. */
  most: 120_000,
  /** How long an approval found by a check waits before this tab says its code was lost. */
  grace: 10_000,
} as const;

/**
 * While `active`, checks the link by itself, so an approval given in the store's tab shows here
 * without a button: every `every` ms while the tab is in view and when it comes back into view,
 * never closer than `gap`, never while a check is in flight. A failure doubles the wait up to
 * `most`; too many requests waits `most`. `lastCheck` (any check's start) restarts the count.
 *
 * An approval this tab did not receive may be another tab's, which is finishing the link with the
 * code: the page waits `grace` and checks again before it says the code was lost, and writes
 * whatever that check finds (linked, when the other tab won).
 */
function usePollWhilePending(active: boolean, actions: Actions, lastCheck: number) {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  // Until when no check may start (the gap after one, or the wait after too many requests). Kept
  // across pauses (a link write in flight, a failed one), so coming back never skips the gap.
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
      const since = latest.current.ticket();
      poll().then(
        (view) => {
          if (!confirming && view.state === "pending" && view.approved) {
            if (!disposed) next(grace, grace, true);
            return;
          }
          latest.current.settleChecked(view, since);
          delay = every;
          if (!disposed) next(delay, gap);
        },
        (error: unknown) => {
          const limited = storeFailure(error) === "RATE_LIMITED";
          delay = limited ? most : Math.min(delay * 2, most);
          if (!disposed) next(delay, limited ? most : gap);
        },
      ).finally(() => (inFlight = false));
    };
    restart.current = () => next(every, gap);
    const onVisible = () => {
      if (document.visibilityState !== "hidden") run();
    };
    const onFocus = () => run();
    // A full round from now, or later if a quiet time is still running.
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
  }, [active, poll]);

  // A check the page did not run (after a decline) counts too: the next one waits a full round.
  useEffect(() => {
    if (!lastCheck) return;
    quietUntil.current = Date.now() + STORE_LINK_POLL.gap;
    restart.current?.();
  }, [lastCheck]);
}

/** Runs `announce` once for each item that appears, never again for one already announced. */
function useAnnounce<T extends object>(items: ReadonlyArray<T | null>, announce: (item: T) => void) {
  const announced = useRef(new WeakSet<object>());
  useEffect(() => {
    for (const item of items) {
      if (!item || announced.current.has(item)) continue;
      announced.current.add(item);
      announce(item);
    }
  });
}

/** The link, and the library of what it installed (read once a link can exist at all). */
function useLinkedLibrary() {
  const link = useStoreLink();
  const library = useStoreLibrary(Boolean(link.data) && link.data?.state !== "unavailable");
  return { link, library };
}

/**
 * The one line under the store's header about the link, when it says something the controls do
 * not: how an attempt ended, an approval that never arrived, installed items kept without a link,
 * a store that cannot be reached or no longer accepts the link, or updates on offer. It sits on
 * its own line, so the header's controls never move.
 */
export function StoreConnectionNotice({ storeName }: { storeName: string }) {
  const t = useTranslations("Store.link");
  const { link, library } = useLinkedLibrary();
  const notice = noticeOf(t, storeName, link.data, library.data);
  if (!notice) return null;
  const Icon = notice.warning ? CircleAlert : Info;
  return (
    <p role="status" className="text-body text-muted-foreground flex items-center gap-2">
      <Icon aria-hidden className={notice.warning ? "text-status-warning size-4 shrink-0" : "size-4 shrink-0"} />
      {notice.text}
    </p>
  );
}

function noticeOf(
  t: ReturnType<typeof useTranslations<"Store.link">>,
  name: string,
  link: StoreLinkView | undefined,
  library: StoreLibrary | undefined,
): { text: string; warning: boolean } | null {
  if (link?.state === "unlinked" && link.ended) return { warning: true, text: t(`ended.${link.ended}`, { name }) };
  if (link?.state === "pending" && link.approved) return { warning: true, text: t("lostCode") };
  if (!library || !link || link.state === "unavailable" || link.state === "pending") return null;
  const installed = library.products.filter((product) => product.state === "installed");
  if (link.state === "unlinked") return installed.length ? { warning: false, text: t("libraryUnlinked") } : null;
  if (library.link === "refused") return { warning: true, text: t("libraryRefused", { name }) };
  if (!library.reachable) return { warning: false, text: t("libraryUnreachable", { name }) };
  const updates = installed.filter((product) => product.updateAvailable && !product.refunded).length;
  return updates ? { warning: false, text: t("updatesAvailable", { count: updates }) } : null;
}

function LinkState({
  state,
  refused,
  storeName,
  admin,
  actions,
}: {
  state: Shown;
  /** The store no longer accepts the link the engine holds: it is not shown as connected. */
  refused: boolean;
  storeName: string;
  admin: boolean;
  actions: Actions;
}) {
  const t = useTranslations("Store.link");
  const { start, complete, disconnect } = actions;
  // A check is not in the way: the page runs them by itself, and the buttons must not blink.
  const busy = start.isPending || complete.isPending || disconnect.isPending;
  switch (state.state) {
    case "linked":
      return (
        <>
          {refused ? (
            <Badge tone="warning">{t("refusedBadge")}</Badge>
          ) : (
            <Badge tone="success">
              <Link2 aria-hidden />
              {t("connected", { workspace: state.workspace.name })}
            </Badge>
          )}
          {admin ? (
            <DestructiveConfirmButton
              label={t("disconnect")}
              icon={Unplug}
              variant="destructive-soft"
              title={t("disconnectTitle", { name: storeName })}
              description={t("disconnectDescription", { name: storeName })}
              onConfirm={() => disconnect.mutate()}
              disabled={busy}
            />
          ) : null}
        </>
      );
    case "pending":
      if (state.approved) {
        return (
          <>
            <Badge tone="warning">{t("pending")}</Badge>
            {admin ? (
              <>
                <Button variant="raised" size="sm" disabled={busy} onClick={() => disconnect.mutate()}>
                  {t("cancel")}
                </Button>
                <Button size="sm" disabled={busy} loading={start.isPending} onClick={() => void restart(actions)}>
                  <RotateCcw aria-hidden />
                  {t("restart")}
                </Button>
              </>
            ) : null}
          </>
        );
      }
      return (
        <>
          <Badge tone="warning">{t("pending")}</Badge>
          {admin ? (
            <>
              <Button variant="raised" size="sm" disabled={busy} onClick={() => disconnect.mutate()}>
                {t("cancel")}
              </Button>
              <Button size="sm" asChild>
                <a href={state.approveUrl}>
                  {t("continue", { name: storeName })}
                  <ExternalLink aria-hidden />
                </a>
              </Button>
            </>
          ) : null}
        </>
      );
    case "unlinked":
      if (!admin) return null;
      return (
        <Button size="sm" disabled={busy} loading={start.isPending} onClick={() => connectToStore(start)}>
          <Link2 aria-hidden />
          {t("connect", { name: storeName })}
        </Button>
      );
  }
}

/**
 * Starts over a link the store approved but whose code never came back: the pending attempt is
 * dropped here, then a new one starts. A failure shows as a notification.
 */
async function restart(actions: Actions) {
  try {
    await actions.disconnect.mutateAsync();
  } catch {
    return;
  }
  connectToStore(actions.start);
}
