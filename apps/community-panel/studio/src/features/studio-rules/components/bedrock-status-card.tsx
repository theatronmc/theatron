"use client";

import { useTranslations } from "next-intl";
import { useLatestResourcePackBuild } from "@/features/authoring-kernel/public";
import { useServerLink } from "@/api/server-runtime";
import { cn } from "@/components/ui/utils";
import { describeBedrockCustomItems, describeBedrockStatus, type BedrockStatusView } from "./bedrock-support";

const TONE_DOT: Record<BedrockStatusView["tone"], string> = {
  ok: "bg-status-online",
  waiting: "bg-status-warning",
  problem: "bg-destructive",
  unknown: "bg-muted-foreground",
};

export function BedrockStatusCard({ serverId }: Readonly<{ serverId: string }>) {
  const t = useTranslations("BedrockSupport");
  const { data: link } = useServerLink(serverId);
  const view = describeBedrockStatus({
    plan: link?.bedrock,
    linkStatus: link?.status,
    runtime: link?.moduleHealth?.bedrock,
    t,
  });
  const pack = useLatestResourcePackBuild(serverId)?.bedrock ?? null;
  const customItems = describeBedrockCustomItems(
    link?.status === "online" ? link.moduleHealth?.bedrock : undefined,
    pack,
    t,
  );
  return (
    <div className="glass flex flex-col gap-2 rounded-2xl p-4" role="status" data-testid="bedrock-status-card">
      <div className="flex items-center gap-2">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONE_DOT[view.tone])} />
        <span className="text-sm font-medium">{view.title}</span>
      </div>
      {view.detail ? <p className="text-muted-foreground text-sm">{view.detail}</p> : null}
      {customItems.length ? (
        <ul aria-label={t("customItemsAria")} className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
          {customItems.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
