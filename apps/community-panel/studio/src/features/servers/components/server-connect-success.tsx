"use client";

import type { ReactNode } from "react";
import Link from "@/components/navigation/guarded-link";
import { useTranslations } from "next-intl";
import { UserPlus, UserRound } from "lucide-react";
import { SuccessCheck, TextsReveal } from "@apeyron-engineering/shared-components/motion";
import type { ServerSummary } from "@apeyron-engineering/shared-types";
import { useWorkspaceLinks } from "@/components/navigation/workspace-links";
import { useAuthorization } from "@/components/auth/authorization";
import { useWorkspacePolicy } from "@/api/workspace-policy";
import { occupiesCollaboratorSeat } from "@/lib/authorization";
import { useTenantMembers } from "@/api/tenants";
import { type ServerLinkDetail } from "@/api/server-runtime";
import { LinkStatus } from "@/components/ui/link-status";
import { useLinkStatusLabel } from "@/i18n/shared-component-labels";
import { Button } from "@/components/ui/button";

function NextRow({
  icon,
  title,
  body,
  action,
}: Readonly<{ icon: ReactNode; title: string; body: string; action: ReactNode }>) {
  return (
    <div className="flex items-center gap-4 py-5">
      <div className="bg-surface-raised text-foreground grid size-10 shrink-0 place-items-center rounded-full">
        {icon}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-base font-medium">{title}</h3>
        <p className="text-muted-foreground text-sm">{body}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

export function ServerConnectSuccess({
  server,
  link,
  onContinue,
}: Readonly<{
  server: ServerSummary;
  link: ServerLinkDetail;
  onContinue: () => void;
}>) {
  const t = useTranslations("ServerConnectGate");
  const statusLabel = useLinkStatusLabel();
  const { isWorkspaceAdmin: isAdmin } = useAuthorization();
  const invite = useWorkspaceLinks()?.invite;
  const { values } = useWorkspacePolicy();
  const { data: members } = useTenantMembers({ limit: 100 }, { enabled: isAdmin && !!invite });
  const seats = values?.["collaborators.max"];
  // Match the engine’s seat count: only active non-owner memberships count.
  const used = members?.items.filter((member) => occupiesCollaboratorSeat(member)).length;
  const canInvite = isAdmin && seats !== undefined && used !== undefined && (seats === null || seats > used);
  const modules = link.firstLink?.modules;

  const meta = [
    link.minecraftVersion && t("metaMinecraft", { version: link.minecraftVersion }),
    link.pluginVersion && t("metaPlugin", { version: link.pluginVersion }),
    link.onlinePlayers !== null && t("metaPlayers", { count: link.onlinePlayers }),
  ].filter(Boolean);

  return (
    <div className="flex min-h-[calc(100dvh-11rem)] flex-1 items-center justify-center">
      <div className="bg-background/40 flex w-full max-w-3xl flex-col gap-8 rounded-[28px] p-6 sm:p-8">
        <div className="flex flex-col items-start gap-3">
          <div className="flex items-center gap-3">
            <SuccessCheck size={36} className="text-status-online" />
            <LinkStatus appearance="pill" status="online" label={statusLabel("online")} />
          </div>
          <TextsReveal className="flex flex-col gap-3">
            <h1 className="text-3xl font-semibold tracking-tight">{t("successTitle", { name: server.name })}</h1>
            <p className="text-muted-foreground font-mono text-sm">{meta.join(" · ")}</p>
          </TextsReveal>
        </div>

        <div className="flex flex-col">
          <h2 className="text-title-3">{t("nextHeading")}</h2>
          <div className="divide-border/50 flex flex-col divide-y">
            <NextRow
              icon={<UserRound className="size-5" aria-hidden />}
              title={t("npcTitle")}
              body={t("npcBody")}
              action={
                <Button asChild>
                  <Link href={`/workspace/servers/${server.id}/studio/map`}>{t("npcAction")}</Link>
                </Button>
              }
            />
            {invite && canInvite && (
              <NextRow
                icon={<UserPlus className="size-5" aria-hidden />}
                title={t("inviteTitle")}
                body={t("inviteBody")}
                action={
                  <Button asChild variant="ghost" size="sm">
                    <Link href={invite}>{t("inviteAction")}</Link>
                  </Button>
                }
              />
            )}
          </div>
        </div>

        {modules && modules.loaded < modules.desired && (
          <p className="text-muted-foreground text-sm">{t("modulesLoading")}</p>
        )}

        <div>
          <Button variant="link" size="sm" className="h-auto px-0" onClick={onContinue}>
            {t("continue")}
          </Button>
        </div>
      </div>
    </div>
  );
}
