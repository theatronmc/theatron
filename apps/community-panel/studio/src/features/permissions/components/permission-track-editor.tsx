"use client";

import type { PermissionRole, PermissionTrack } from "@apeyron-engineering/shared-types";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, GitBranch, GripVertical, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function PermissionTrackEditor({
  track,
  roles,
  hasTracks,
  onChange,
  onDelete,
  onCreate,
}: Readonly<{
  track: PermissionTrack | null;
  roles: PermissionRole[];
  hasTracks: boolean;
  onChange: (track: PermissionTrack) => void;
  onDelete: (track: PermissionTrack) => void;
  onCreate: () => void;
}>) {
  const t = useTranslations("PermissionTrackEditor");
  if (!track)
    return (
      <section
        data-permission-pane
        className="bg-surface flex h-[640px] flex-col items-center justify-center gap-4 rounded-lg p-8 text-center"
      >
        <GitBranch className="text-muted-foreground size-8 opacity-60" />
        <div className="space-y-1">
          <h3 className="font-medium">{hasTracks ? t("noneSelected") : t("noTracks")}</h3>
          <p className="text-muted-foreground max-w-sm text-sm">
            {hasTracks ? t("noneSelectedHint") : t("noTracksHint")}
          </p>
        </div>
        <Button type="button" className="px-8" onClick={onCreate}>
          <Plus /> {t("newTrack")}
        </Button>
      </section>
    );

  return (
    <section
      data-permission-pane
      className="flex h-[640px] min-w-0 flex-col overflow-hidden rounded-lg bg-surface p-4 sm:p-5"
    >
      <header className="flex shrink-0 items-start justify-between gap-4 px-1 pb-5">
        <div>
          <h2 className="text-xl font-semibold">{track.displayName}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("roleCount", { count: track.roleIds.length })}</p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t("delete", { name: track.displayName })}
          onClick={() => onDelete(track)}
        >
          <Trash2 />
        </Button>
      </header>
      <div className="grid shrink-0 gap-2">
        <Label htmlFor={`track-name-${track.id}`}>{t("name")}</Label>
        <Input
          id={`track-name-${track.id}`}
          value={track.displayName}
          onChange={(event) => onChange({ ...track, displayName: event.target.value })}
        />
      </div>
      <div className="mt-6 flex min-h-0 flex-1 flex-col">
        <div>
          <h3 className="font-medium">{t("promotionOrder")}</h3>
          <p className="text-muted-foreground mt-1 text-sm">{t("promotionOrderHint")}</p>
        </div>
        <ol className="mt-4 grid min-h-0 gap-2 overflow-y-auto pr-1">
          {track.roleIds.map((roleId, roleIndex) => {
            const role = roles.find((candidate) => candidate.id === roleId);
            const label = role?.displayName ?? t("roleUnavailable");
            return (
              <li key={roleId} className="bg-background/35 flex items-center gap-2 rounded-sm px-3 py-2">
                <GripVertical className="text-muted-foreground size-4" />
                <span className="bg-overlay text-muted-foreground flex size-7 items-center justify-center rounded-full text-xs">
                  {roleIndex + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={roleIndex === 0}
                  aria-label={t("moveUp", { name: label })}
                  onClick={() => onChange({ ...track, roleIds: move(track.roleIds, roleIndex, -1) })}
                >
                  <ArrowUp />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={roleIndex === track.roleIds.length - 1}
                  aria-label={t("moveDown", { name: label })}
                  onClick={() => onChange({ ...track, roleIds: move(track.roleIds, roleIndex, 1) })}
                >
                  <ArrowDown />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("removeRole", { name: label })}
                  onClick={() =>
                    onChange({ ...track, roleIds: track.roleIds.filter((_, current) => current !== roleIndex) })
                  }
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
          {track.roleIds.length === 0 && (
            <li className="text-muted-foreground flex min-h-40 items-center justify-center rounded-md bg-background/30 p-6 text-center text-sm">
              {t("addFirst")}
            </li>
          )}
        </ol>
      </div>
      <Select
        value="none"
        onValueChange={(roleId) => {
          if (roleId !== "none") onChange({ ...track, roleIds: [...track.roleIds, roleId] });
        }}
      >
        <SelectTrigger aria-label={t("addRoleTo", { name: track.displayName })} className="mt-4 w-full">
          <SelectValue placeholder={t("addRole")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t("addRole")}</SelectItem>
          {roles
            .filter((role) => !track.roleIds.includes(role.id))
            .map((role) => (
              <SelectItem key={role.id} value={role.id}>
                {role.displayName}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </section>
  );
}

function move<T>(items: T[], index: number, delta: number): T[] {
  const copy = [...items];
  const removed = copy.splice(index, 1);
  if (removed.length === 0) return items;
  copy.splice(index + delta, 0, ...removed);
  return copy;
}
