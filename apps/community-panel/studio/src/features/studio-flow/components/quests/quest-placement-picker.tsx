"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { PlacementPickerItem, PlacementPickerPage } from "@apeyron-engineering/shared-types";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";
import {
  NpcHeadAvatar,
  useResolvedNpcHead,
  type NpcHeadSource,
  useCompositionPlacementPage,
} from "@/features/authoring-kernel/public";
import type { ReachLocationTarget } from "./quest-editor-model";

export interface PlacementGroupLabels {
  current: string;
  regions: string;
  pois: string;
}

type QuestPlacementItem = ComboboxItem & { placement?: PlacementPickerItem; target?: ReachLocationTarget };

export function placementPickerItems(
  pages: PlacementPickerPage[] | undefined,
  selectedKey: string,
  pinnedSelection: PlacementPickerItem | undefined,
  groups: PlacementGroupLabels,
): QuestPlacementItem[] {
  const byKey = new Map<string, QuestPlacementItem>();
  for (const page of pages ?? []) {
    for (const placement of page.items) {
      if (!byKey.has(placement.key)) {
        byKey.set(placement.key, {
          value: placement.key,
          label: placement.label,
          keywords: [placement.key],
          placement,
        });
      }
    }
  }
  const items = [...byKey.values()];
  if (selectedKey && !byKey.has(selectedKey)) {
    const pinned = pinnedSelection?.key === selectedKey ? pinnedSelection : undefined;
    items.unshift({
      value: selectedKey,
      label: pinned?.label ?? selectedKey,
      group: groups.current,
      ...(pinned ? { placement: pinned } : {}),
    });
  }
  return items;
}

function placementTarget(placement: PlacementPickerItem): ReachLocationTarget | null {
  if (placement.kind === "region") return { kind: "region", key: placement.key };
  if (placement.kind === "world-point" && placement.semanticKind === "poi") return { kind: "poi", key: placement.key };
  return null;
}

export function locationPickerItems(
  pages: PlacementPickerPage[] | undefined,
  selected: ReachLocationTarget | undefined,
  pinnedSelection: PlacementPickerItem | undefined,
  groups: PlacementGroupLabels,
): QuestPlacementItem[] {
  const byValue = new Map<string, QuestPlacementItem>();
  for (const placement of (pages ?? []).flatMap((page) => page.items)) {
    const target = placementTarget(placement);
    if (!target) continue;
    const value = `${target.kind}:${target.key}`;
    if (byValue.has(value)) continue;
    byValue.set(value, {
      value,
      label: placement.label,
      group: target.kind === "region" ? groups.regions : groups.pois,
      keywords: [placement.key],
      placement,
      target,
    });
  }
  const items = [...byValue.values()];
  const selectedValue = selected ? `${selected.kind}:${selected.key}` : "";
  if (selected && !items.some((item) => item.value === selectedValue)) {
    const placement = pinnedSelection?.key === selected.key ? pinnedSelection : undefined;
    items.unshift({
      value: selectedValue,
      label: placement?.label ?? selected.key,
      group: groups.current,
      ...(placement ? { placement } : {}),
      target: selected,
    });
  }
  return items;
}

export function QuestPlacementPicker({
  compositionId,
  serverId,
  kind,
  value,
  onValueChange,
}: Readonly<{
  compositionId?: string;
  serverId: string;
  kind: "npc" | "region";
  value: string;
  onValueChange: (value: string) => void;
}>) {
  const t = useTranslations("QuestPlacementPicker");
  const groups = { current: t("groups.current"), regions: t("groups.regions"), pois: t("groups.pois") };
  const label = kind === "npc" ? t("character") : t("region");

  return (
    <RemotePlacementCombobox
      compositionId={compositionId}
      serverId={serverId}
      query={{ kind }}
      selectedKey={value}
      value={value}
      buildItems={(pages, pinnedSelection) => placementPickerItems(pages, value, pinnedSelection, groups)}
      onValueChange={(nextValue) => onValueChange(nextValue)}
      ariaLabel={label}
      placeholder={kind === "npc" ? t("chooseNpc") : t("chooseRegion")}
      searchPlaceholder={kind === "npc" ? t("searchNpcs") : t("searchRegions")}
      emptyMessage={kind === "npc" ? t("noNpcs") : t("noRegions")}
    />
  );
}

export function QuestLocationPicker({
  compositionId,
  serverId,
  value,
  onValueChange,
  onValidityChange,
}: Readonly<{
  compositionId?: string;
  serverId: string;
  value?: ReachLocationTarget;
  onValueChange: (value: ReachLocationTarget | undefined) => void;
  onValidityChange?: (valid: boolean) => void;
}>) {
  const t = useTranslations("QuestPlacementPicker");
  const groups = { current: t("groups.current"), regions: t("groups.regions"), pois: t("groups.pois") };
  const selectedValue = value ? `${value.kind}:${value.key}` : "";

  return (
    <RemotePlacementCombobox
      compositionId={compositionId}
      serverId={serverId}
      query={{ kinds: ["region", "poi"] }}
      selectedKey={value?.key ?? ""}
      value={selectedValue}
      buildItems={(pages, pinnedSelection) => locationPickerItems(pages, value, pinnedSelection, groups)}
      onValueChange={(_nextValue, item) => {
        onValueChange(item?.target);
        onValidityChange?.(!!item?.target);
      }}
      onSelectedItemResolved={(item) =>
        onValidityChange?.(!!value && !!item && locationTargetMatchesPlacement(value, item))
      }
      ariaLabel={t("location")}
      placeholder={t("chooseLocation")}
      searchPlaceholder={t("searchLocations")}
      emptyMessage={t("noLocations")}
    />
  );
}

type RemotePlacementComboboxProps = {
  compositionId?: string;
  serverId: string;
  query: { kind?: "npc" | "region"; kinds?: Array<"region" | "poi"> };
  selectedKey: string;
  value: string;
  buildItems: (pages: PlacementPickerPage[] | undefined, pinnedSelection?: PlacementPickerItem) => QuestPlacementItem[];
  onValueChange: (value: string, item?: QuestPlacementItem) => void;
  onSelectedItemResolved?: (item: PlacementPickerItem | null) => void;
  ariaLabel: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
};

function RemotePlacementCombobox({
  compositionId,
  serverId,
  query,
  selectedKey,
  value,
  buildItems,
  onValueChange,
  onSelectedItemResolved,
  ariaLabel,
  placeholder,
  searchPlaceholder,
  emptyMessage,
}: Readonly<RemotePlacementComboboxProps>) {
  const t = useTranslations("QuestPlacementPicker");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [pinnedSelection, setPinnedSelection] = useState<PlacementPickerItem>();
  const page = useCompositionPlacementPage({
    compositionId,
    ...query,
    selectedKey: selectedKey || undefined,
    search,
    limit: 20,
    enabled: open || !!selectedKey,
  });
  const pages = page.data?.pages;
  const resolvedSelection = useMemo(() => {
    if (!selectedKey || !pages) return null;
    const selectedFromEngine = pages.find((currentPage) => currentPage.selectedItem !== undefined)?.selectedItem;
    if (selectedFromEngine !== undefined) return selectedFromEngine;
    return pages.flatMap((currentPage) => currentPage.items).find((item) => item.key === selectedKey) ?? null;
  }, [pages, selectedKey]);

  useEffect(() => {
    if (!selectedKey || resolvedSelection === null) {
      setPinnedSelection(undefined);
      return;
    }
    setPinnedSelection(resolvedSelection);
  }, [resolvedSelection, selectedKey]);
  useEffect(() => {
    if (!onSelectedItemResolved || !page.data || page.isError) return;
    onSelectedItemResolved(resolvedSelection);
  }, [onSelectedItemResolved, page.data, page.isError, resolvedSelection]);

  const items = useMemo(
    () => buildItems(pages, resolvedSelection ?? pinnedSelection),
    [buildItems, pages, pinnedSelection, resolvedSelection],
  );

  return (
    <Combobox
      items={items}
      value={value}
      onValueChange={(nextValue) =>
        onValueChange(
          nextValue,
          items.find((item) => item.value === nextValue),
        )
      }
      ariaLabel={ariaLabel}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      emptyMessage={emptyMessage}
      onSearchChange={setSearch}
      minSearchLength={2}
      debounceMs={300}
      loading={page.isLoading || (page.isFetching && !page.isFetchingNextPage)}
      hasNextPage={!!page.hasNextPage}
      loadingNextPage={page.isFetchingNextPage}
      onLoadMore={() => void page.fetchNextPage()}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSearch("");
      }}
      renderItem={(item) => <PlacementPickerRow item={item} serverId={serverId} />}
      renderSelectedItem={(item) => <PlacementPickerRow item={item} serverId={serverId} compact />}
      errorMessage={page.isError ? t("loadError") : undefined}
      onRetry={page.isError ? () => void page.refetch() : undefined}
    />
  );
}

function locationTargetMatchesPlacement(target: ReachLocationTarget, placement: PlacementPickerItem): boolean {
  return target.kind === "region"
    ? placement.kind === "region" && placement.key === target.key
    : placement.kind === "world-point" && placement.semanticKind === "poi" && placement.key === target.key;
}

function PlacementPickerRow({
  item,
  serverId,
  compact = false,
}: Readonly<{
  item: QuestPlacementItem;
  serverId: string;
  compact?: boolean;
}>) {
  const source = npcHeadSource(item.placement);
  const head = useResolvedNpcHead(serverId, source);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      {item.placement?.kind === "npc" ? (
        <span
          className={`bg-surface-raised grid shrink-0 place-items-center overflow-hidden ${compact ? "size-6 rounded-xs" : "size-8 rounded-xs"}`}
        >
          {head ? (
            <NpcHeadAvatar image={head} alt="" size={compact ? 24 : 32} className={compact ? "size-6" : "size-8"} />
          ) : (
            <span aria-hidden className="text-muted-foreground text-xs font-semibold">
              {item.label.slice(0, 1).toUpperCase()}
            </span>
          )}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.label}</span>
    </div>
  );
}

function npcHeadSource(placement: PlacementPickerItem | undefined): NpcHeadSource | null {
  if (placement?.npcPreview?.type === "preset") {
    return { type: "preset", key: placement.npcPreview.presetKey };
  }
  if (placement?.npcPreview?.type === "mojang-account") {
    return { type: "mojang-account", username: placement.npcPreview.username };
  }
  return null;
}
