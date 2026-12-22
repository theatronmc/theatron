"use client";

import { useEffect, useRef, useState } from "react";
import type { StoreLinkCompletion } from "@apeyron-engineering/store-contract";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExternalLink, Link2, Unplug } from "lucide-react";
import type { StoreLinkView } from "@apeyron-engineering/store-contract";
import { LINK_CODE_QUERY, LINK_RETURN_QUERY } from "@apeyron-engineering/store-contract/schemas";
import { storeFailure, useStoreLink, useStoreLinkActions } from "@/api/store";
import { useAuthorization } from "@/components/auth/authorization";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";

type Actions = ReturnType<typeof useStoreLinkActions>;
type Shown = Exclude<StoreLinkView, { state: "unavailable" }>;

/**
 * The workspace's link to its store, in the store's header: Connect for an administrator, the
 * wait for approval, and the linked workspace with Disconnect. A member sees the state only. When
 * the store sends the browser back, the query is dropped from the address at once, whoever is
 * looking; for an administrator with a pending link, the link is then finished (with the store's
 * code) or checked (after a decline, which carries no code) once.
 */
export function StoreConnection({ storeName }: { storeName: string }) {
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

  useEffect(() => {
    if (returnedLink === null || returned) return;
    setReturned({ linkId: returnedLink, code: returnedCode });
    router.replace(pathname);
  }, [returnedLink, returnedCode, returned, router, pathname]);

  useEffect(() => {
    if (!returned || !isWorkspaceAdmin || link.data?.state !== "pending" || finished.current) return;
    finished.current = true;
    if (returned.code) complete.mutate({ linkId: returned.linkId, code: returned.code } satisfies StoreLinkCompletion);
    else check.mutate();
  }, [returned, isWorkspaceAdmin, link.data?.state, complete, check]);

  const failed = start.error ?? complete.error ?? check.error ?? disconnect.error;
  const notice = noticeOf(t, storeName, link.data, failed, actions);
  if (!link.data || link.data.state === "unavailable") return null;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <LinkState state={link.data} storeName={storeName} admin={isWorkspaceAdmin} actions={actions} />
      </div>
      {notice ? (
        <p role={notice.role} className={notice.role === "alert" ? "text-destructive-text text-caption" : "text-muted-foreground text-caption"}>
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
  if (failed) return { role: "alert", text: t(storeFailure(failed) === "RATE_LIMITED" ? "rateLimited" : "failed", { name }) };
  if (link?.state === "unlinked" && link.ended) return { role: "status", text: t(`ended.${link.ended}`, { name }) };
  if (disconnect.data && !disconnect.data.revokedAtStore) return { role: "status", text: t("disconnectedLocally", { name }) };
  return null;
}

function LinkState({ state, storeName, admin, actions }: { state: Shown; storeName: string; admin: boolean; actions: Actions }) {
  const t = useTranslations("Store.link");
  const { start, complete, check, disconnect } = actions;
  const busy = start.isPending || complete.isPending || check.isPending || disconnect.isPending;
  switch (state.state) {
    case "linked":
      return (
        <>
          <Badge tone="success">
            <Link2 aria-hidden />
            {t("connected", { workspace: state.workspace.name })}
          </Badge>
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
      return (
        <>
          <Badge tone="warning">{t("pending", { name: storeName })}</Badge>
          {admin ? (
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => disconnect.mutate()}>
                {t("cancel")}
              </Button>
              <Button variant="secondary" size="sm" disabled={busy} loading={check.isPending} onClick={() => check.mutate()}>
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
        <Button
          size="sm"
          disabled={busy}
          loading={start.isPending}
          onClick={() =>
            start.mutate(undefined, {
              onSuccess: (next) => {
                if (next.state === "pending") window.location.assign(next.approveUrl);
              },
            })
          }
        >
          <Link2 aria-hidden />
          {t("connect", { name: storeName })}
        </Button>
      );
  }
}
