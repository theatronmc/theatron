"use client";

import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Search, Users } from "lucide-react";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import type { LivePlayerDetail, LivePlayerSummary } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { entityGridClassName, GridSkeleton } from "@/components/minecraft/entity-grid";
import { useServerLivePlayer, useServerLivePlayers } from "@/features/servers/api/live-players";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerLink } from "@/api/server-runtime";
import { cn } from "@/components/ui/utils";
import { LivePlayerCard } from "./live-player-card";
import { livePlayerNavigation, type LivePlayerNavigationIntent } from "@/features/servers/utils/live-player-navigation";

const PAGE_SIZE = 24;

/** The route supplies the same detail sheet used by the Studio world map. */
export interface LivePlayerSheetProps {
  serverId: string;
  player: LivePlayerDetail["player"];
  loading: boolean;
  identity: { key: string; name: string };
  canModerate: boolean;
  canReadInventory: boolean;
  onClose: () => void;
}

export function LivePlayersScreen({
  serverId,
  PlayerSheet,
}: Readonly<{
  serverId: string;
  PlayerSheet: ComponentType<LivePlayerSheetProps>;
}>) {
  const t = useTranslations("LivePlayers");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlSearch = params.get("search") ?? "";
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const [search, setSearch] = useState(urlSearch);
  const [selected, setSelected] = useState<LivePlayerSummary | null>(null);
  const { isWorkspaceAdmin } = useAuthorization();
  const link = useServerLink(serverId, { refetchInterval: 2000 });
  const moderationAvailable = link.data?.moduleHealth?.loaded.includes("moderation") === true;
  const canModerate = isWorkspaceAdmin && moderationAvailable;
  const roster = useServerLivePlayers(serverId, {
    search: urlSearch || undefined,
    limit: PAGE_SIZE,
    offset: (requestedPage - 1) * PAGE_SIZE,
  });
  const detail = useServerLivePlayer(serverId, selected?.key);

  const navigate = useCallback(
    (nextSearch: string, page: number, intent: LivePlayerNavigationIntent) => {
      const destination = livePlayerNavigation(pathname, nextSearch, page, intent);
      router[destination.method](destination.href);
    },
    [pathname, router],
  );

  useEffect(() => setSearch(urlSearch), [urlSearch]);
  useEffect(() => {
    if (search === urlSearch) return;
    const timeout = setTimeout(() => navigate(search.trim(), 1, "filter"), 300);
    return () => clearTimeout(timeout);
  }, [navigate, search, urlSearch]);
  useEffect(() => {
    // Clamp against the new query’s total once it arrives.
    if (!roster.data || roster.isPlaceholderData) return;
    const lastPage = Math.max(1, Math.ceil(roster.data.total / PAGE_SIZE));
    if (requestedPage > lastPage) navigate(urlSearch, lastPage, "normalize");
  }, [navigate, roster.data, roster.isPlaceholderData, requestedPage, urlSearch]);

  const data = roster.data;
  const resultsSuffix = data && urlSearch ? ` · ${t("results", { count: data.total })}` : "";
  const turning = roster.isPlaceholderData;
  const noMatches = data?.snapshotState === "ready" && data.onlineTotal > 0 && data.total === 0;
  const empty = data?.snapshotState === "ready" && data.onlineTotal === 0;

  let notice: ReactNode = null;
  if (data?.snapshotState === "unavailable") notice = <Empty icon={Users} title={t("unavailable")} />;
  else if (data?.snapshotState === "pending") notice = <Empty icon={Users} title={t("syncing")} />;
  else if (empty) notice = <Empty icon={Users} title={t("none")} />;
  else if (noMatches) notice = <Empty icon={Search} title={t("noMatch")} />;

  return (
    <section className="space-y-6 pt-12 lg:pt-0">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {data ? `${t("online", { count: data.onlineTotal })}${resultsSuffix}` : t("updates")}
          </p>
        </div>
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("searchPlaceholder")}
            className="h-11 rounded-[28px] border-0 pl-11"
            aria-label={t("searchLabel")}
          />
        </div>
      </header>

      <SkeletonReveal
        loading={roster.isPending}
        skeleton={
          <div className="[&_[data-slot=skeleton]]:animate-none">
            <GridSkeleton />
          </div>
        }
      >
        {notice ?? (
          <div
            className={cn(
              entityGridClassName,
              "stagger-children transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-smooth-out)]",
              turning && "pointer-events-none opacity-50",
            )}
            aria-busy={turning || undefined}
            inert={turning || undefined}
          >
            {data?.items.map((player, index) => (
              <LivePlayerCard
                key={player.key}
                serverId={serverId}
                player={player}
                index={index}
                onOpen={() => setSelected(player)}
              />
            ))}
          </div>
        )}
      </SkeletonReveal>

      {data && Math.ceil(data.total / PAGE_SIZE) > 1 ? (
        <nav className="flex items-center justify-center gap-3" aria-label={t("pages")}>
          <Button
            variant="secondary"
            size="icon"
            disabled={requestedPage <= 1}
            onClick={() => navigate(urlSearch, requestedPage - 1, "paginate")}
            aria-label={t("previous")}
          >
            <ChevronLeft />
          </Button>
          <span className="text-muted-foreground text-sm">
            {t("page", { page: requestedPage, pages: Math.ceil(data.total / PAGE_SIZE) })}
          </span>
          <Button
            variant="secondary"
            size="icon"
            disabled={requestedPage >= Math.ceil(data.total / PAGE_SIZE)}
            onClick={() => navigate(urlSearch, requestedPage + 1, "paginate")}
            aria-label={t("next")}
          >
            <ChevronRight />
          </Button>
        </nav>
      ) : null}

      {selected && (detail.isPending || detail.data) ? (
        <PlayerSheet
          serverId={serverId}
          player={detail.data?.player ?? null}
          loading={detail.isPending}
          identity={{ key: selected.key, name: selected.name }}
          canModerate={canModerate}
          canReadInventory={moderationAvailable}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </section>
  );
}

function Empty({ icon: Icon, title }: Readonly<{ icon: typeof Users; title: string }>) {
  return (
    <div className="bg-background/40 flex min-h-72 flex-col items-center justify-center gap-3 rounded-[28px] p-8 text-center">
      <Icon className="text-muted-foreground size-8" aria-hidden />
      <p className="text-muted-foreground text-sm">{title}</p>
    </div>
  );
}
