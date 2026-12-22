"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PermissionTrack } from "@apeyron-engineering/shared-types";
import { Check, GitBranch, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/components/ui/utils";

export function PermissionTrackList({
  tracks,
  selectedTrackId,
  onSelect,
  onCreate,
}: Readonly<{
  tracks: PermissionTrack[];
  selectedTrackId: string | null;
  onSelect: (trackId: string) => void;
  onCreate: () => void;
}>) {
  const t = useTranslations("PermissionTrackList");
  const [search, setSearch] = useState("");
  const visibleTracks = tracks.filter((track) =>
    track.displayName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );

  return (
    <aside
      data-permission-pane
      className="flex h-[640px] flex-col overflow-hidden rounded-lg bg-surface p-4"
      aria-label={t("title")}
    >
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <GitBranch className="text-primary size-4" />
          <h2 className="text-xs font-semibold tracking-[0.14em] uppercase">{t("title")}</h2>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onCreate}>
          <Plus /> {t("newTrack")}
        </Button>
      </div>
      <div className="relative mt-5">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
        <Input
          aria-label={t("search")}
          placeholder={t("searchPlaceholder")}
          className="pl-11"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {tracks.length === 0 ? (
        <div
          data-slot="permission-list-content"
          className="text-muted-foreground mt-4 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm"
        >
          <GitBranch className="size-7 opacity-60" />
          <p>{t("empty")}</p>
        </div>
      ) : null}
      {tracks.length > 0 && visibleTracks.length === 0 ? (
        <div
          data-slot="permission-list-content"
          className="text-muted-foreground mt-4 flex min-h-0 flex-1 items-center justify-center px-4 text-center text-sm"
        >
          {t("noMatch")}
        </div>
      ) : null}
      {tracks.length > 0 && visibleTracks.length > 0 ? (
        <div
          data-slot="permission-list-content"
          className="mt-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1"
        >
          {visibleTracks.map((track) => {
            const selected = track.id === selectedTrackId;
            return (
              <button
                key={track.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(track.id)}
                className={cn(
                  "bg-background/35 flex min-h-16 w-full items-center gap-3 rounded-[18px] border border-transparent px-4 text-left transition-colors",
                  "hover:bg-surface-raised focus-visible:border-primary focus-visible:outline-none",
                  selected && "border-primary/70 bg-surface-raised",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate font-medium", selected && "text-primary")}>
                    {track.displayName}
                  </span>
                  <span className="text-muted-foreground mt-1 block text-xs">
                    {t("roles", { count: track.roleIds.length })}
                  </span>
                </span>
                {selected && (
                  <span className="bg-primary text-primary-foreground flex size-5 shrink-0 items-center justify-center rounded-full">
                    <Check className="size-3" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
