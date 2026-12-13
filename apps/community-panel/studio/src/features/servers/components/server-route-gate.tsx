"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { CrossFade } from "@/components/motion/cross-fade";
import { useServer } from "@/api/servers";
import { useServerLink, type ServerLinkDetail } from "@/api/server-runtime";
import { ServerActionBar } from "@/components/layouts/server-action-bar";
import { ServerConnectGate } from "@/features/servers/components/server-connect-gate";
import { ServerConnectSuccess } from "@/features/servers/components/server-connect-success";
import { ServerOfflineGate } from "@/features/servers/components/server-offline-gate";

export type ServerRoutePolicy = "connected" | "authoring";

/** Route layouts supply the capability policy explicitly so each group declares its gate. */
export function ServerRouteGate({
  policy,
  serverId,
  showActionBar,
  children,
}: {
  policy: ServerRoutePolicy;
  serverId: string;
  showActionBar: boolean;
  children: React.ReactNode;
}) {
  const { data: server } = useServer(serverId);
  const { data: link, isPending: linkPending } = useServerLink(serverId);
  return (
    <ServerRouteGateView
      policy={policy}
      server={server}
      link={link}
      linkPending={linkPending}
      showActionBar={showActionBar}
    >
      {children}
    </ServerRouteGateView>
  );
}

function ServerRouteGateView({
  policy,
  server,
  link,
  linkPending,
  showActionBar,
  children,
}: {
  policy: ServerRoutePolicy;
  server: ServerSummary | undefined;
  link: ServerLinkDetail | undefined;
  linkPending: boolean;
  showActionBar: boolean;
  children: React.ReactNode;
}) {
  const tCommon = useTranslations("Common");
  const online = link?.status === "online";
  const allowed = policy === "authoring" || online;
  const loading = linkPending;
  // Show first-link success only on the page visit that saw the connect gate.
  const waiting = !loading && !allowed && link?.status !== "offline";
  const [sawGate, setSawGate] = useState(false);
  const [continued, setContinued] = useState(false);
  useEffect(() => {
    if (waiting) setSawGate(true);
  }, [waiting]);

  // A stable route key keeps children mounted across link polls.
  const view = loading
    ? "loading"
    : sawGate && online && !continued && server && link
      ? "success"
      : allowed
        ? "route"
        : link?.status === "offline"
          ? "offline"
          : "connect";

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <CrossFade contentKey={view} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {view === "loading" ? (
            <div className="flex min-h-[calc(100dvh-11rem)] flex-1 items-center justify-center">
              <Loader2
                className="text-primary size-6 animate-spin"
                aria-label={tCommon("loading")}
              />
            </div>
          ) : view === "success" && server && link ? (
            <ServerConnectSuccess server={server} link={link} onContinue={() => setContinued(true)} />
          ) : view === "route" ? (
            children
          ) : view === "offline" && link ? (
            <ServerOfflineGate
              server={server ?? null}
              lastSeenAt={link.lastSeenAt ?? null}
            />
          ) : (
            <ServerConnectGate server={server ?? null} />
          )}
        </CrossFade>
      </div>

      {showActionBar && allowed ? <ServerActionBar /> : null}
    </>
  );
}
