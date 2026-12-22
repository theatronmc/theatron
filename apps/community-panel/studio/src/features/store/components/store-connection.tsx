"use client";

import { useEffect, useRef, useState } from "react";
import type { StoreLinkCompletion } from "@apeyron-engineering/store-contract";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExternalLink, Link2, RotateCcw, Unplug } from "lucide-react";
import type { StoreLibrary, StoreLinkView } from "@apeyron-engineering/store-contract";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";
import { storeFailure, useStoreLibrary, useStoreLink, useStoreLinkActions } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { connectToStore } from "@/features/store/utils/connect";
import { forgetLinkCodes, takeLinkCode } from "@/features/store/utils/link-code";

type Actions = ReturnType<typeof useStoreLinkActions>;
type Shown = Exclude<StoreLinkView, { state: "unavailable" }>;

/**
 * The workspace's link to its store, in the store's header: Connect for an administrator, the
 * wait for approval, and the linked workspace with Disconnect. A member sees the state only. When
 * the store sends the browser back, the query is dropped from the address at once, whoever is
 * looking; for an administrator with a pending link, the link is then finished (with the store's
 * code) or checked (after a decline, which carries no code) once. The code comes from the address
 * or, after a sign-in on the way, from the tab's session storage (`link-code.ts`). A link the store
 * approved whose code was lost can only start again, which the header offers. Under the controls
 * it also says how what the workspace installed from the store stands: kept without a link (connect
 * to update or reinstall), kept while the store is unreachable, and updates on offer.
 */
export function StoreConnection({ storeName }: Readonly<{ storeName: string }>) {
  const t = useTranslations("Store.link");
  const { isWorkspaceAdmin } = useAuthorization();
  const link = useStoreLink();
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

  const failed = start.error ?? complete.error ?? check.error ?? disconnect.error;
  const library = useStoreLibrary(Boolean(link.data) && link.data?.state !== "unavailable");
  const notice =
    noticeOf(t, storeName, link.data, failed, actions) ?? libraryNotice(t, storeName, link.data, library.data);
  if (!link.data || link.data.state === "unavailable") return null;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <LinkState
          state={link.data}
          refused={library.data?.link === "refused"}
          storeName={storeName}
          admin={isWorkspaceAdmin}
          actions={actions}
        />
      </div>
      {notice ? (
        <p
          role={notice.role}
          className={
            notice.role === "alert" ? "text-destructive-text text-caption" : "text-muted-foreground text-caption"
          }
        >
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}

/** The line under the controls: the last failure, how an attempt ended, or a local-only disconnect. */
function noticeOf(
  t: ReturnType<typeof useTranslations<"Store.link">>,
  name: string,
  link: StoreLinkView | undefined,
  failed: Error | null,
  { disconnect }: Actions,
): { text: string; role: "alert" | "status" } | null {
  if (failed)
    return { role: "alert", text: t(storeFailure(failed) === "RATE_LIMITED" ? "rateLimited" : "failed", { name }) };
  if (link?.state === "unlinked" && link.ended) return { role: "status", text: t(`ended.${link.ended}`, { name }) };
  if (link?.state === "pending" && link.approved) return { role: "status", text: t("lostCode", { name }) };
  if (disconnect.data && !disconnect.data.revokedAtStore)
    return { role: "status", text: t("disconnectedLocally", { name }) };
  return null;
}

/**
 * How the installed library stands, when it says something the controls do not: installed items
 * kept without a link, a store that cannot be reached or no longer accepts the link, or updates.
 */
function libraryNotice(
  t: ReturnType<typeof useTranslations<"Store.link">>,
  name: string,
  link: StoreLinkView | undefined,
  library: StoreLibrary | undefined,
): { text: string; role: "status" } | null {
  if (!library || !link || link.state === "unavailable" || link.state === "pending") return null;
  const installed = library.products.filter((product) => product.state === "installed");
  if (link.state === "unlinked") {
    return installed.length ? { role: "status", text: t("libraryUnlinked", { count: installed.length, name }) } : null;
  }
  if (library.link === "refused") return { role: "status", text: t("libraryRefused", { name }) };
  if (!library.reachable) return { role: "status", text: t("libraryUnreachable", { name }) };
  const updates = installed.filter((product) => product.updateAvailable && !product.refunded).length;
  return updates ? { role: "status", text: t("updatesAvailable", { count: updates }) } : null;
}

function LinkState({
  state,
  refused,
  storeName,
  admin,
  actions,
}: Readonly<{
  state: Shown;
  /** The store no longer accepts the link the engine holds: it is not shown as connected. */
  refused: boolean;
  storeName: string;
  admin: boolean;
  actions: Actions;
}>) {
  const t = useTranslations("Store.link");
  const { start, complete, check, disconnect } = actions;
  const busy = start.isPending || complete.isPending || check.isPending || disconnect.isPending;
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
            <Badge tone="warning">{t("pending", { name: storeName })}</Badge>
            {admin ? (
              <>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => disconnect.mutate()}>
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
          <Badge tone="warning">{t("pending", { name: storeName })}</Badge>
          {admin ? (
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => disconnect.mutate()}>
                {t("cancel")}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                loading={check.isPending}
                onClick={() => check.mutate()}
              >
                {t("checkAgain")}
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
 * dropped here, then a new one starts. A failure shows in the header's notice.
 */
async function restart(actions: Actions) {
  try {
    await actions.disconnect.mutateAsync();
  } catch {
    return;
  }
  connectToStore(actions.start);
}
