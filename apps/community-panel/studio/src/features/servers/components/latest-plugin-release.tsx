"use client";

import { Boxes, CalendarDays, Download } from "lucide-react";
import { useTranslations } from "next-intl";
import type { PluginVersionDownload } from "@apeyron-engineering/shared-types";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { formatReleaseDay } from "@/lib/format-release-day";
import { formatSize } from "@/lib/format-size";
import { MinecraftVersionPicker, useSelectedTarget } from "./minecraft-version-picker";

/** @public */
export function LatestPluginRelease({ newest }: Readonly<{ newest: PluginVersionDownload }>) {
  const t = useTranslations("PluginLatest");
  const locale = useFormatLocale();
  return (
    <section className="glass grid gap-8 rounded-[28px] p-6 sm:p-8 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:gap-10">
      <div className="flex min-w-0 flex-col gap-6 xl:py-2">
        <div className="bg-primary/15 text-primary grid size-16 place-items-center rounded-md">
          <Boxes className="size-8" aria-hidden />
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-primary text-sm font-semibold tracking-wide uppercase">{t("latest")}</p>
            {newest.mandatory ? <Badge tone="danger">{t("recommended")}</Badge> : null}
          </div>
          <p className="font-mono text-5xl font-semibold tracking-tight sm:text-6xl">v{newest.version}</p>
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <CalendarDays className="size-4" aria-hidden />
            {formatReleaseDay(newest.releasedAt, locale)}
          </p>
        </div>
        {newest.changelog ? (
          <p className="text-foreground/85 max-w-xl text-base leading-relaxed whitespace-pre-wrap">
            {newest.changelog}
          </p>
        ) : null}
      </div>

      <DownloadCard release={newest} />
    </section>
  );
}

function DownloadCard({ release }: Readonly<{ release: PluginVersionDownload }>) {
  const t = useTranslations("PluginLatest");
  const locale = useFormatLocale();
  const { targets } = release;
  const [target, setSelectedId] = useSelectedTarget(targets);
  if (!target) return null;
  const facts = [
    { label: t("java"), value: `${target.requiredJavaVersion}+` },
    { label: t("paperBuild"), value: target.paperBuild ? `#${target.paperBuild}` : "—" },
    { label: t("size"), value: formatSize(target.jarSize, locale) },
  ];

  return (
    <article
      className="bg-surface flex aspect-[5/4] w-full max-w-lg flex-col justify-between gap-6 self-start justify-self-center rounded-lg p-6 sm:p-7 xl:justify-self-end"
      data-testid="latest-download"
    >
      <div className="flex items-center gap-4">
        <div className="bg-background/60 grid size-16 shrink-0 place-items-center rounded-2xl">
          <MinecraftItemIcon itemKey="grass_block" className="size-10" />
        </div>
        <div className="min-w-0">
          <h3 className="text-2xl font-semibold tracking-tight">{t("pluginForPaper")}</h3>
          <p className="text-muted-foreground font-mono text-sm">v{release.version}</p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-muted-foreground text-sm">{t("serverVersion")}</span>
        <MinecraftVersionPicker
          targets={targets}
          value={target.targetId}
          onChange={setSelectedId}
          className="h-11 w-full"
        />
      </div>

      <dl className="grid grid-cols-3 gap-2">
        {facts.map((fact) => (
          <div
            key={fact.label}
            className="bg-background/40 flex min-w-0 flex-col gap-1 rounded-2xl px-2.5 py-2.5 sm:px-3"
          >
            <dt className="text-muted-foreground text-xs">{fact.label}</dt>
            <dd className="truncate text-sm font-medium tabular-nums sm:text-base">{fact.value}</dd>
          </div>
        ))}
      </dl>

      <Button asChild size="lg" className="w-full">
        <a href={target.jarUrl} download>
          <Download className="size-4" /> {t("downloadFor", { version: target.minecraftVersion })}
        </a>
      </Button>
    </article>
  );
}
