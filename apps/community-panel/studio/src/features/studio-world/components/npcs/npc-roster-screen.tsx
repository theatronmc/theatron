"use client";

import { CrossFade } from "@/components/motion/cross-fade";
import { NumberSubtle } from "@apeyron-engineering/shared-components/motion";
import { useEffect, useMemo, useState } from "react";
import Link from "@/components/navigation/guarded-link";
import { useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Map as MapIcon,
  RotateCcw,
  Trash2,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { MODULE_TYPE } from "@apeyron-engineering/shared-types";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import {
  useServerActionBarPlacement,
  useServerSave,
} from "@/components/navigation/server-save-guard";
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
import { EditorTopBar } from "@/features/studio-world/components/npcs/editor-top-bar";
import {
  useAuthoringServer,
  useServerWorldCatalog,
  type MapMarker,
  type WorldMap,
  DEFAULT_NPC_POINT,
  NPC_MOVEMENTS,
  readNpcPoint,
  type NpcPointSettings,
  DEFAULT_GOAL,
  DEFAULT_NAMEPLATE,
  clampCount,
  crowdDefaults,
  inhabitantName,
  isCustomised,
  readOverrides,
  type CrowdDefaults,
  type Override,
  type OverridePatch,
  worldMapHref,
} from "@/features/authoring-kernel/public";
import { npcProfilePageImpact } from "@/features/studio-world/npc-profile/codec/npc-profile-projection";
import { useNpcProfileAuthoring } from "@/features/studio-world/npc-profile/session/use-npc-profile-authoring";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RowActionMenu } from "@/components/admin/row-action-menu";
import { resolveServerWorldKey } from "@/features/studio-world/navigation/use-server-world-selection";
import { NpcProfile } from "./npc-profile";
import {
  canonicalOperationalWorldPath,
  canonicalStudioFlowPagePath,
} from "@/lib/studio-route-contract";

interface Crowd {
  zoneId: string;
  zoneKey: string;
  zoneLabel: string;
  moduleId: string;
  config: Record<string, unknown>;
  count: number;
  defaults: CrowdDefaults;
  patrolAnchor: { x: number; z: number; label: string };
  patrolPolygon: Array<{ x: number; z: number }>;
}

export function npcRosterEmptyStateMapHref(
  serverId: string,
  worldKey: string,
): string {
  return `${canonicalOperationalWorldPath(serverId)}?world=${encodeURIComponent(worldKey)}`;
}

function readCrowds(map: WorldMap): Crowd[] {
  const crowds: Crowd[] = [];
  for (const zone of map.zones) {
    for (const mod of zone.modules ?? []) {
      if (mod.type !== MODULE_TYPE.POPULATION) continue;
      crowds.push({
        zoneId: zone.id,
        zoneKey: zone.key,
        zoneLabel: zone.label,
        moduleId: mod.id,
        config: mod.config,
        count: clampCount(mod.config.count),
        defaults: crowdDefaults(mod.config),
        patrolAnchor: {
          x: zone.vertices.reduce((sum, point) => sum + point.x, 0) / zone.vertices.length,
          z: zone.vertices.reduce((sum, point) => sum + point.z, 0) / zone.vertices.length,
          label: zone.label,
        },
        patrolPolygon: zone.vertices,
      });
    }
  }
  return crowds;
}

function keyOf(moduleId: string, index: number): string {
  return `${moduleId}#${index}`;
}

function pageKeyOf(marker: MapMarker): string | null {
  return marker.npcPage ? marker.npcPage.subjectNodeId ? `node:${marker.npcPage.subjectNodeId}` : `page:${marker.npcPage.pageId}` : null;
}

function regionPanelHref(serverId: string, worldKey: string, zoneId: string): string {
  return worldMapHref(canonicalOperationalWorldPath(serverId), { world: worldKey, selection: { type: "region", id: zoneId }, panel: "inspector", camera: null });
}

function readPoints(map: WorldMap): MapMarker[] {
  return (map.markers ?? []).filter((m) => m.kind === "npc");
}

export function pointAsOverride(settings: NpcPointSettings): Override {
  return {
    index: 0,
    name: settings.name,
    skin: settings.skin,
    skinSource: settings.skinSource,
    character: null,
    movement: settings.movement,
    roamRadius: settings.roamRadius,
    speed: settings.speed,
    pauseSeconds: settings.pauseSeconds,
    equipment: settings.equipment,
    goal: settings.goal,
    inventory: settings.inventory,
    lookClose: settings.lookClose,
    pose: settings.pose,
    nameplate: settings.nameplate,
    patrol: settings.patrol,
    properties: settings.properties,
  };
}

export function applyPointPatch(
  settings: NpcPointSettings,
  patch: OverridePatch,
): NpcPointSettings {
  return {
    ...settings,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.skin !== undefined ? { skin: patch.skin } : {}),
    ...(patch.skinSource !== undefined ? { skinSource: patch.skinSource } : {}),
    ...(patch.movement !== undefined
      ? {
          movement: NPC_MOVEMENTS.includes(
            patch.movement as NpcPointSettings["movement"],
          )
            ? (patch.movement as NpcPointSettings["movement"])
            : "idle",
        }
      : {}),
    ...(patch.roamRadius !== undefined
      ? {
          roamRadius:
            patch.roamRadius == null
              ? DEFAULT_NPC_POINT.roamRadius
              : Math.max(1, Math.min(128, patch.roamRadius)),
        }
      : {}),
    ...(patch.speed !== undefined
      ? {
          speed:
            patch.speed === "slow" || patch.speed === "fast"
              ? patch.speed
              : "normal",
        }
      : {}),
    ...(patch.pauseSeconds !== undefined
      ? { pauseSeconds: patch.pauseSeconds ?? DEFAULT_NPC_POINT.pauseSeconds }
      : {}),
    ...(patch.equipment !== undefined
      ? { equipment: patch.equipment ?? DEFAULT_NPC_POINT.equipment }
      : {}),
    ...(patch.goal !== undefined ? { goal: patch.goal ?? DEFAULT_GOAL } : {}),
    ...(patch.inventory !== undefined
      ? { inventory: patch.inventory ?? [] }
      : {}),
    ...(patch.lookClose !== undefined
      ? { lookClose: patch.lookClose ?? null }
      : {}),
    ...(patch.pose !== undefined ? { pose: patch.pose ?? "stand" } : {}),
    ...(patch.nameplate !== undefined
      ? { nameplate: patch.nameplate ?? DEFAULT_NAMEPLATE }
      : {}),
    ...(patch.patrol !== undefined ? { patrol: patch.patrol ?? null } : {}),
    ...(patch.properties !== undefined
      ? { properties: patch.properties ?? {} }
      : {}),
  };
}

function withInhabitantPatch(
  prev: WorldMap,
  moduleId: string,
  index: number,
  fields: OverridePatch,
): WorldMap {
  return {
    ...prev,
    zones: prev.zones.map((zone) => ({
      ...zone,
      modules: (zone.modules ?? []).map((mod) => {
        if (mod.id !== moduleId) return mod;
        const overrides = readOverrides(mod.config.inhabitants);
        const current = overrides.find(
          (override) => override.index === index,
        ) ?? { index };
        const updated: Override = { ...current, ...fields };
        const rest = overrides.filter((override) => override.index !== index);
        const inhabitants = (
          isCustomised(updated) ? [...rest, updated] : rest
        ).sort((a, b) => a.index - b.index);
        return { ...mod, config: { ...mod.config, inhabitants } };
      }),
    })),
  };
}

function withPointPatch(
  prev: WorldMap,
  markerId: string,
  fields: OverridePatch,
): WorldMap {
  return {
    ...prev,
    markers: prev.markers.map((marker) => {
      if (marker.id !== markerId) return marker;
      const npc = applyPointPatch(readNpcPoint(marker.npc), fields);
      const label =
        fields.name !== undefined
          ? (fields.name ?? marker.label)
          : marker.label;
      return { ...marker, label, npc: { ...npc, name: null } };
    }),
  };
}

export function NpcRosterScreen() {
  const t = useTranslations("NpcRoster");
  const { serverId } = useAuthoringServer();
  const searchParams = useSearchParams();

  const worldCatalog = useServerWorldCatalog(serverId);
  const selectedWorldKey = resolveServerWorldKey(worldCatalog.data?.worlds ?? [], searchParams.get("world"));
  const [authoringWorldKey, setAuthoringWorldKey] = useState(selectedWorldKey ?? "world");
  const [selected, setSelected] = useState<string | null>(null);
  const [pendingDeletedId, setPendingDeletedId] = useState<string | null>(null);
  const [dirtyHandle, setDirtyHandle] = useState<string | null>(null);
  const [pointDelete, setPointDelete] = useState<MapMarker | null>(null);
  const { map, roster, update: patch, save, reload, dirty, saving, loading, loadError, activeResourceKey, profileReady, focus } = useNpcProfileAuthoring({
    serverId,
    worldKey: authoringWorldKey,
    resourceKey: selected ?? undefined,
  });
  const displayedSelected = profileReady ? selected : activeResourceKey;
  useServerActionBarPlacement("top");

  useEffect(() => {
    if (!dirty && !saving && selectedWorldKey && selectedWorldKey !== authoringWorldKey) {
      setAuthoringWorldKey(selectedWorldKey);
    }
  }, [authoringWorldKey, dirty, saving, selectedWorldKey]);

  const crowds = useMemo(() => (map ? readCrowds(map) : []), [map]);
  const points = useMemo(() => (map ? readPoints(map) : []), [map]);
  const total = roster.length;

  const allKeys = useMemo(
    () => roster.map((item) => item.resourceKey),
    [roster],
  );
  const groupedRoster = useMemo(() => Map.groupBy(roster, (item) => item.groupLabel), [roster]);
  useServerSave({
    publicationScope: "studio:npcs",
    dirty,
    saving,
    onSave: async () => {
      const handle = pendingDeletedId ?? dirtyHandle ?? displayedSelected;
      if (!handle) return;
      await save();
      setPendingDeletedId(null);
      setDirtyHandle(null);
    },
    onConflictReload: reload,
  });

  useEffect(() => {
    const changingWorld = selectedWorldKey !== null && selectedWorldKey !== authoringWorldKey;
    if (worldCatalog.isPending || changingWorld || loading || pendingDeletedId || dirty) return;
    if (selected && allKeys.includes(selected)) return;
    const focus = searchParams.get("focus");
    const target = focus === null
      ? roster[0]
      : roster.find((item) => item.resourceKey === focus || item.pageResourceKey === focus);
    setSelected(target?.resourceKey ?? null);
  }, [allKeys, authoringWorldKey, dirty, loading, pendingDeletedId, roster, searchParams, selected, selectedWorldKey, worldCatalog.isPending]);

  function patchInhabitant(
    moduleId: string,
    index: number,
    fields: OverridePatch,
  ) {
    setDirtyHandle(keyOf(moduleId, index));
    patch((prev) => withInhabitantPatch(prev, moduleId, index, fields));
  }

  function patchPoint(marker: MapMarker, fields: OverridePatch) {
    setDirtyHandle(pageKeyOf(marker));
    patch((prev) => withPointPatch(prev, marker.id, fields));
  }

  async function deletePoint(marker: MapMarker) {
    setPendingDeletedId(pageKeyOf(marker));
    setDirtyHandle(pageKeyOf(marker));
    patch((prev) => ({
      ...prev,
      markers: prev.markers.filter((candidate) => candidate.id !== marker.id),
    }));
    try {
      await save();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("deleteFailed"),
      );
      return;
    }
    setPendingDeletedId(null);
    setDirtyHandle(null);
    toast.success(t("deleted", { name: marker.label }));
  }

  function reset(moduleId: string, index: number) {
    setDirtyHandle(keyOf(moduleId, index));
    patch((prev: WorldMap) => ({
      ...prev,
      zones: prev.zones.map((zone) => ({
        ...zone,
        modules: (zone.modules ?? []).map((mod) => {
          if (mod.id !== moduleId) return mod;
          const merged = readOverrides(mod.config.inhabitants).filter(
            (o) => o.index !== index,
          );
          return { ...mod, config: { ...mod.config, inhabitants: merged } };
        }),
      })),
    }));
  }

  const selPoint = (displayedSelected?.startsWith("page:") || displayedSelected?.startsWith("node:"))
    ? (points.find((p) => pageKeyOf(p) === displayedSelected || `page:${p.npcPage?.pageId}` === displayedSelected) ?? null)
    : null;
  const selPointSettings = selPoint ? readNpcPoint(selPoint.npc) : null;
  const deletionImpact = useMemo(() => {
    const impact = npcProfilePageImpact(focus);
    const parts = [
      impact && impact.placements > 0 ? t("impactPlacements", { count: impact.placements }) : null,
      impact && impact.dialogues > 0 ? t("impactDialogues", { count: impact.dialogues }) : null,
      impact && impact.interaction > 0 ? t("impactInteraction", { count: impact.interaction }) : null,
    ].filter((part): part is string => part !== null);
    return (name: string) => parts.length > 0
      ? t("deleteDescriptionWith", { name, parts: parts.join(", ") })
      : t("deleteDescription", { name });
  }, [focus, t]);

  const [selModuleId, selIndexRaw] = (displayedSelected ?? "").split("#");
  const selIndex = Number(selIndexRaw);
  const selCrowd = crowds.find((c) => c.moduleId === selModuleId) ?? null;
  const selOverride =
    selCrowd && Number.isFinite(selIndex)
      ? readOverrides(selCrowd.config.inhabitants).find(
          (o) => o.index === selIndex,
        )
      : undefined;

  const pos = displayedSelected ? allKeys.indexOf(displayedSelected) : -1;
  const selectNpc = (next: string) => {
    if (!profileReady) return;
    if (pendingDeletedId) {
      toast.info(t("saveDeletionFirst"));
      return;
    }
    if (dirty && dirtyHandle && next !== dirtyHandle) {
      toast.info(t("saveChangesFirst"));
      return;
    }
    setSelected(next);
  };
  const step = (delta: number) => {
    if (!profileReady || allKeys.length === 0) return;
    const base = pos < 0 ? 0 : pos;
    selectNpc(allKeys[(base + delta + allKeys.length) % allKeys.length]);
  };

  if (map === null || (selected !== null && displayedSelected === null)) {
    if (loadError) return <p className="text-destructive-text p-4 text-sm">{t("loadError")}</p>;
    return <p className="text-muted-foreground p-4 text-sm">{t("loading")}</p>;
  }

  if (total === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <EditorTopBar icon={Users} title={t("title")} />
        <EmptyState
          icon={Users}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={
            <Button asChild>
              <Link href={npcRosterEmptyStateMapHref(serverId, authoringWorldKey)}>
                <MapIcon />
                {t("goToMap")}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <EditorTopBar
        icon={Users}
        title={
          selPoint
            ? (selPointSettings?.name ?? selPoint.label)
            : selCrowd
              ? inhabitantName(selCrowd.defaults, selIndex, selOverride)
              : t("title")
        }
        actions={
          <>
            <span className="text-muted-foreground hidden text-[11px] sm:inline">
              <NumberSubtle value={pos + 1} /> / <NumberSubtle value={total} />
            </span>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={t("previous")}
              onClick={() => step(-1)}
              disabled={!profileReady}
            >
              <ChevronLeft />
            </Button>

            <Select value={displayedSelected ?? undefined} onValueChange={selectNpc} disabled={!profileReady}>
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
              onClick={() => step(1)}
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
                onClick={() => reset(selCrowd.moduleId, selIndex)}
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
                    onSelect: () => setPointDelete(selPoint),
                  },
                ]}
              />
            ) : null}
          </>
        }
      />

      <CrossFade contentKey={displayedSelected ?? ""} className="flex min-h-0 flex-1 flex-col">
      {selPoint?.npcPage && selPointSettings ? (
        <NpcProfile
          serverId={serverId}
          variant="point"
          index={0}
          override={{
            ...pointAsOverride(selPointSettings),
            name: selPoint.label,
          }}
          defaults={{ genericName: selPoint.label }}
          config={{}}
          interactionsHref={canonicalStudioFlowPagePath(serverId, selPoint.npcPage.pageId)}
          patrolAnchor={{ x: selPoint.x, z: selPoint.z, label: selPoint.label }}
          patrolMap={map}
          worldKey={authoringWorldKey}
          onPatch={(patch) => patchPoint(selPoint, patch)}
        />
      ) : selCrowd && Number.isFinite(selIndex) ? (
        <NpcProfile
          serverId={serverId}
          index={selIndex}
          override={selOverride}
          defaults={selCrowd.defaults}
          config={selCrowd.config}
          interactionsHref={focus?.kind === "population" && focus.page && focus.moduleId === selCrowd.moduleId && focus.region.key === selCrowd.zoneKey
            ? canonicalStudioFlowPagePath(serverId, focus.page.body.pageId)
            : regionPanelHref(serverId, authoringWorldKey, selCrowd.zoneId)}
          patrolAnchor={selCrowd.patrolAnchor}
          patrolMap={map}
          patrolPolygon={selCrowd.patrolPolygon}
          worldKey={authoringWorldKey}
          onPatch={(patch) =>
            patchInhabitant(selCrowd.moduleId, selIndex, patch)
          }
        />
      ) : (
        <p className="text-muted-foreground p-4 text-sm">
          {t("chooseFromList")}
        </p>
      )}
      </CrossFade>

      <ConfirmDialog
        open={pointDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPointDelete(null);
        }}
        title={t("deleteConfirmTitle")}
        description={pointDelete ? deletionImpact(pointDelete.label) : undefined}
        confirmLabel={t("deleteConfirm")}
        onConfirm={async () => {
          if (pointDelete) await deletePoint(pointDelete);
        }}
      />
    </div>
  );
}
