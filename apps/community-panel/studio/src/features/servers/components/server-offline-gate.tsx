"use client";

import { Unplug } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { LinkStatusDot, relativeTime } from "@/components/ui/link-status";

/** A previously linked server can reconnect with its existing installation credentials. */
export function ServerOfflineGate({
  server,
  lastSeenAt,
}: {
  server: ServerSummary | null;
  lastSeenAt: string | null;
}) {
  const t = useTranslations("ServerOfflineGate");
  const seen = relativeTime(lastSeenAt);

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-1 items-center justify-center">
      <div className="bg-background/40 flex w-full max-w-2xl flex-col gap-6 rounded-[28px] p-6 sm:p-8">
        <div className="flex flex-col gap-2">
          <span className="text-status-offline flex items-center gap-2 text-xs font-medium tracking-wide uppercase">
            <LinkStatusDot status="offline" />
            {t("connectionLost")}
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">
            {server ? t("titleNamed", { name: server.name }) : t("titleAnonymous")}
          </h1>
          <p className="text-muted-foreground">
            {t("description")}
          </p>
        </div>

        <div className="bg-surface-raised text-muted-foreground flex items-center gap-3 rounded-2xl p-4 text-sm">
          <Unplug className="text-status-offline size-5 shrink-0" aria-hidden />
          <span>
            {seen ? (
              t.rich("lastSeen", {
                when: seen,
                strong: (chunks) => (
                  <strong className="text-foreground" title={lastSeenAt ?? undefined}>
                    {chunks}
                  </strong>
                ),
              })
            ) : (
              t("unreachable")
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
