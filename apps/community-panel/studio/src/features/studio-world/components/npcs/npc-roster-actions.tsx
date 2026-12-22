"use client";

import { NumberSubtle } from "@apeyron-engineering/shared-components/motion";
import { ChevronLeft, ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ServerSaveStatus } from "@/components/layouts/server-action-bar";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RowActionMenu } from "@/components/admin/row-action-menu";
import { isCustomised, type MapMarker, type Override } from "@/features/authoring-kernel/public";
import type { NpcProfileCatalogSnapshot } from "@/features/studio-world/codec/npc-profile-projection";
import type { Crowd } from "./npc-roster-model";

type RosterItem = NpcProfileCatalogSnapshot["roster"][number];

export function NpcRosterActions({
  serverId,
  position,
  total,
  profileReady,
  selected,
  groupedRoster,
  selCrowd,
  selIndex,
  selOverride,
  selPoint,
  onStep,
  onSelect,
  onReset,
  onRequestPointDelete,
}: Readonly<{
  serverId: string;
  position: number;
  total: number;
  profileReady: boolean;
  selected: string | null;
  groupedRoster: Map<string, RosterItem[]>;
  selCrowd: Crowd | null;
  selIndex: number;
  selOverride: Override | undefined;
  selPoint: MapMarker | null;
  onStep: (delta: number) => void;
  onSelect: (next: string) => void;
  onReset: (moduleId: string, index: number) => void;
  onRequestPointDelete: (marker: MapMarker) => void;
}>) {
  const t = useTranslations("NpcRoster");
  return (
    <>
      <span className="text-muted-foreground hidden text-[11px] sm:inline">
        <NumberSubtle value={position + 1} /> / <NumberSubtle value={total} />
      </span>
      <Button
        variant="secondary"
        size="icon-sm"
        aria-label={t("previous")}
        onClick={() => onStep(-1)}
        disabled={!profileReady}
      >
        <ChevronLeft />
      </Button>

      <Select value={selected ?? undefined} onValueChange={onSelect} disabled={!profileReady}>
        <SelectTrigger className="h-8 min-w-[12rem] text-xs">
          <SelectValue placeholder={t("choose")} />
        </SelectTrigger>
        <SelectContent>
          {[...groupedRoster].map(([groupLabel, items]) => (
            <SelectGroup key={groupLabel}>
              <SelectLabel>{groupLabel}</SelectLabel>
              {items.map((item) => (
                <SelectItem key={item.resourceKey} value={item.resourceKey}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>

      <Button
        variant="secondary"
        size="icon-sm"
        aria-label={t("next")}
        onClick={() => onStep(1)}
        disabled={!profileReady}
      >
        <ChevronRight />
      </Button>

      {selCrowd && isCustomised(selOverride) ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("reset")}
          title={t("reset")}
          onClick={() => onReset(selCrowd.moduleId, selIndex)}
          className="text-muted-foreground hover:text-foreground"
        >
          <RotateCcw />
        </Button>
      ) : null}

      <ServerSaveStatus serverId={serverId} />
      {selPoint ? (
        <RowActionMenu
          label={t("moreActions", { name: selPoint.label })}
          actions={[
            {
              id: "delete",
              label: t("deleteNamed", { name: selPoint.label }),
              icon: Trash2,
              destructive: true,
              onSelect: () => onRequestPointDelete(selPoint),
            },
          ]}
        />
      ) : null}
    </>
  );
}
