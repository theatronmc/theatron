"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Download, MonitorDown, Server } from "lucide-react";
import { TextsReveal } from "@apeyron-engineering/shared-components/motion";
import { useWorkspaceLinks } from "@/components/navigation/workspace-links";
import Link from "@/components/navigation/guarded-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";

function PathCard({
  icon,
  title,
  body,
  badge,
  action,
  className,
}: Readonly<{
  icon: ReactNode;
  title: string;
  body: string;
  badge?: ReactNode;
  action: ReactNode;
  className?: string;
}>) {
  return (
    <article className={cn("bg-surface flex min-h-[196px] flex-col gap-5 rounded-[28px] p-6", className)}>
      <div className="flex items-start justify-between gap-4">
        <div className="bg-surface-raised text-foreground grid size-12 shrink-0 place-items-center rounded-2xl">
          {icon}
        </div>
        {badge}
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="text-title-3">{title}</h3>
        <p className="text-muted-foreground text-body">{body}</p>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-3">{action}</div>
    </article>
  );
}

export function FirstServerPanel({ onConnect }: Readonly<{ onConnect: () => void }>) {
  const launcher = useWorkspaceLinks()?.launcher;
  const t = useTranslations("FleetHome");
  return (
    <div className="flex flex-col gap-6 p-2">
      <TextsReveal className="flex flex-col gap-1">
        <h2 className="text-title-2">{t("firstServerTitle")}</h2>
        {launcher && <p className="text-muted-foreground text-body max-w-2xl">{t("firstServerIntro")}</p>}
      </TextsReveal>
      <div className={cn("grid gap-4", launcher && "md:grid-cols-2")}>
        {launcher && (
          <PathCard
            className="order-2 md:order-1"
            icon={<MonitorDown className="size-6" aria-hidden />}
            title={t("launcherTitle")}
            body={t("launcherBody")}
            badge={<Badge>{t("launcherBadge")}</Badge>}
            action={
              <>
                <Button asChild className="max-md:hidden">
                  <Link href={launcher}>
                    <Download /> {t("launcherAction")}
                  </Link>
                </Button>
                <span className="text-muted-foreground text-caption max-md:hidden">{t("launcherCaption")}</span>
                <span className="text-muted-foreground text-caption md:hidden">{t("launcherPhone")}</span>
              </>
            }
          />
        )}
        <PathCard
          className="order-1 md:order-2"
          icon={<Server className="size-6" aria-hidden />}
          title={t("ownTitle")}
          body={t("ownBody")}
          action={
            <>
              <Button onClick={onConnect} className="md:hidden">
                {t("ownAction")}
              </Button>
              <Button variant="secondary" onClick={onConnect} className="max-md:hidden">
                {t("ownAction")}
              </Button>
            </>
          }
        />
      </div>
    </div>
  );
}
