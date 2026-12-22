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

async function restart(actions: Actions) {
  try {
    await actions.disconnect.mutateAsync();
  } catch {
    return;
  }
  connectToStore(actions.start);
}
