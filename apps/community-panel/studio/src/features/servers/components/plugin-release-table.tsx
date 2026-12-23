"use client";

import { Collapsible, CollapsibleChevron } from "@apeyron-engineering/shared-components/motion";
import { Fragment, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, CalendarDays, Download, Search } from "lucide-react";
import { RELEASE_CHANNELS, type PluginVersionDownload, type ReleaseChannel } from "@apeyron-engineering/shared-types";
import { DataTablePager } from "@/components/admin/data-table-pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePluginReleasePage } from "@/features/servers/api/plugin-releases";
import { useDebouncedSearch } from "@/hooks/debounce";
import { useListParams } from "@/hooks/use-list-params";
import { formatReleaseDay } from "@/lib/format-release-day";
import { formatSize } from "@/lib/format-size";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { cn } from "@/components/ui/utils";
import { MinecraftVersionPicker, useSelectedTarget } from "./minecraft-version-picker";

const ALL = "all";

const isChannel = (value: string | null): value is ReleaseChannel =>
  (RELEASE_CHANNELS as readonly string[]).includes(value ?? "");

/** @public */
export function PluginReleaseTable() {
  const t = useTranslations("PluginReleases");
  const {
    search,
    currentPage,
    pageSize,
    offset,
    limit,
    filters,
    onSearchChange,
    onPageChange,
    onPageSizeChange,
    onFilterChange,
  } = useListParams({ filters: ["channel"] });
  const channel = isChannel(filters.channel) ? filters.channel : null;
  const [typed, setTyped] = useDebouncedSearch(search, onSearchChange);
  const [open, setOpen] = useState<string | null>(null);
  const { data, isPending, isError, isPlaceholderData, refetch } = usePluginReleasePage({
    search: search || undefined,
    channel: channel ?? undefined,
    limit,
    offset,
  });
  const shown = data?.data ?? [];

  return (
    <section className="glass flex flex-1 flex-col gap-6 rounded-[28px] p-6 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-muted-foreground text-sm">{t("description")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden
            />
            <Input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("search")}
              className="w-48 pl-9"
            />
          </div>
          <Tabs
            value={channel ?? ALL}
            onValueChange={(value) => onFilterChange("channel", value === ALL ? null : value)}
          >
            <TabsList aria-label={t("channel")}>
              <TabsTrigger value={ALL}>{t("all")}</TabsTrigger>
              {RELEASE_CHANNELS.map((candidate) => (
                <TabsTrigger key={candidate} value={candidate}>
                  {t(`channels.${candidate}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>

      {isError ? (
        <EmptyState
          tone="error"
          icon={AlertTriangle}
          title={t("loadFailed")}
          onRetry={() => void refetch()}
          retryLabel={t("tryAgain")}
        />
      ) : null}
      {!isPending && !isError && shown.length === 0 ? <EmptyState icon={Search} title={t("empty")} /> : null}
      {!isPending && !isError && shown.length > 0 ? (
        <div
          className={cn(
            "bg-surface flex flex-col overflow-clip rounded-lg transition-opacity lg:flex-1",
            isPlaceholderData && "pointer-events-none opacity-60",
          )}
          aria-busy={isPlaceholderData || undefined}
          inert={isPlaceholderData || undefined}
        >
          <Table containerClassName="fit-list:min-h-28 fit-list:flex-1 fit-list:overflow-auto fit-list:[contain:size]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-4">{t("version")}</TableHead>
                <TableHead className="px-4">{t("releaseDate")}</TableHead>
                <TableHead className="px-4 text-right">{t("download")}</TableHead>
                <TableHead className="w-12 px-2">
                  <span className="sr-only">{t("details")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((release) => (
                <ReleaseRow
                  key={release.version}
                  release={release}
                  expanded={open === release.version}
                  onToggle={() => setOpen(open === release.version ? null : release.version)}
                />
              ))}
            </TableBody>
          </Table>
          <DataTablePager
            currentPage={currentPage}
            pageSize={pageSize}
            total={data?.total ?? 0}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      ) : null}
    </section>
  );
}

function ReleaseRow({
  release,
  expanded,
  onToggle,
}: Readonly<{
  release: PluginVersionDownload;
  expanded: boolean;
  onToggle: () => void;
}>) {
  const t = useTranslations("PluginReleases");
  const locale = useFormatLocale();
  const [target, setSelectedId] = useSelectedTarget(release.targets);

  return (
    <Fragment>
      <TableRow>
        <TableCell className="px-4 py-4">
          <span className="flex items-center gap-2">
            <span className="font-mono text-base font-semibold">{release.version}</span>
            {release.channel !== "release" ? <Badge>{t(`channels.${release.channel}`)}</Badge> : null}
          </span>
        </TableCell>
        <TableCell className="text-muted-foreground px-4">
          <span className="flex items-center gap-1.5 tabular-nums">
            <CalendarDays className="size-4" aria-hidden />
            {formatReleaseDay(release.releasedAt, locale)}
          </span>
        </TableCell>
        <TableCell className="px-4">
          {target ? (
            <div className="flex items-center justify-end gap-2">
              <MinecraftVersionPicker
                targets={release.targets}
                value={target.targetId}
                onChange={setSelectedId}
                label={t("versionFor", { version: release.version })}
                className="w-44"
              />
              <Button asChild variant="secondary" size="icon">
                <a
                  href={target.jarUrl}
                  download
                  aria-label={t("downloadFor", { version: release.version, minecraft: target.minecraftVersion })}
                  title={t("buildTitle", {
                    minecraft: target.minecraftVersion,
                    size: formatSize(target.jarSize, locale),
                  })}
                >
                  <Download className="size-4" aria-hidden />
                </a>
              </Button>
            </div>
          ) : null}
        </TableCell>
        <TableCell className="px-2">
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={expanded}
            aria-label={t("detailsFor", { version: release.version })}
            onClick={onToggle}
          >
            <CollapsibleChevron open={expanded} />
          </Button>
        </TableCell>
      </TableRow>
      <TableRow className={cn("hover:bg-transparent", !expanded && "border-0")} aria-hidden={!expanded || undefined}>
        <TableCell colSpan={4} className="px-4 py-0">
          <Collapsible open={expanded} lazy innerClassName="flex flex-col gap-4 pb-5">
            <p className="text-muted-foreground text-sm whitespace-pre-wrap">{release.changelog || t("noNotes")}</p>
            <div className="flex flex-wrap gap-2">
              {release.targets.map((build) => (
                <span
                  key={build.targetId}
                  className="bg-background/40 text-muted-foreground rounded-full px-3 py-1 text-xs tabular-nums"
                >
                  {t("build", {
                    minecraft: build.minecraftVersion,
                    java: build.requiredJavaVersion,
                    size: formatSize(build.jarSize, locale),
                  })}
                </span>
              ))}
            </div>
          </Collapsible>
        </TableCell>
      </TableRow>
    </Fragment>
  );
}
