"use client";

import { BookOpen, Boxes, Gauge, Map, Shapes, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useServerLink } from "@/api/server-runtime";
import { StatDashboard } from "@/components/ui/stat-card";
import { FeatureCard } from "@/features/servers/components/feature-card";
import { isComingSoon } from "@/lib/features";

export function ServerDashboard({ serverId }: Readonly<{ serverId: string }>) {
  const t = useTranslations("ServerOverview");
  const { data: link } = useServerLink(serverId);
  const base = `/workspace/servers/${serverId}`;

  return (
    <div className="grid gap-4 pt-12 lg:grid-cols-3 lg:pt-0">
      <div className="stagger-children flex flex-col gap-4 lg:col-span-2">
        <StatDashboard
          className="lg:min-h-[400px]"
          stats={[
            {
              icon: Users,
              label: t("playersOnline"),
              value: link?.onlinePlayers ?? 0,
              pulse: true,
              className: "sm:col-span-2",
            },
            {
              icon: Gauge,
              label: t("tps"),
              value: link?.tps ?? "—",
              format: (tps) => tps.toFixed(1),
            },
            {
              icon: Boxes,
              label: t("version"),
              value: link?.minecraftVersion ?? "—",
            },
          ]}
        />
        <FeatureCard
          className="hidden min-h-[400px] lg:flex"
          index={2}
          image="/posters/app/mc-villagers.png"
          eyebrow={t("studioEyebrow")}
          title={t("studio")}
          href={`${base}/studio`}
          icon={Shapes}
        />
      </div>

      <div className="stagger-children flex flex-col gap-4">
        <FeatureCard
          className="min-h-[190px]"
          index={1}
          image="/posters/app/mc-hero.png"
          eyebrow={t("worldEyebrow")}
          title={t("world")}
          href={`${base}/world`}
          icon={Map}
        />
        <FeatureCard
          className="min-h-[190px]"
          index={3}
          image="/posters/app/mc-village.png"
          eyebrow={t("scenariosEyebrow")}
          title={t("scenarios")}
          href={`${base}/studio/scenarios`}
          icon={BookOpen}
          comingSoon={isComingSoon("scenarios")}
        />
      </div>
    </div>
  );
}
