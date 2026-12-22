"use client";

import { CrossFade } from "@/components/motion/cross-fade";
import { useEffect, useMemo, useState } from "react";
import Link from "@/components/navigation/guarded-link";
import { useSearchParams } from "next/navigation";
import { Map as MapIcon, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { useServerActionBarPlacement, useServerSave } from "@/components/navigation/server-save-guard";
import { EditorTopBar } from "@/features/studio-world/components/npcs/editor-top-bar";
import {
  useAuthoringServer,
  useServerWorldCatalog,
  type MapMarker,
  type WorldMap,
  readNpcPoint,
  inhabitantName,
  readOverrides,
  type OverridePatch,
} from "@/features/authoring-kernel/public";
import { npcProfilePageImpact } from "@/features/studio-world/codec/npc-profile-projection";
import { useNpcProfileAuthoring } from "@/features/studio-world/session/use-npc-profile-authoring";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { resolveServerWorldKey } from "@/features/studio-world/hooks/use-server-world-selection";
import { NpcProfile } from "./npc-profile";
import { NpcRosterActions } from "./npc-roster-actions";
import {
  findPointForSelection,
  keyOf,
  npcRosterEmptyStateMapHref,
  pageKeyOf,
  pointAsOverride,
  readCrowds,
  readPoints,
  regionPanelHref,
  withInhabitantPatch,
  withInhabitantReset,
  withoutMarker,
  withPointPatch,
} from "./npc-roster-model";
import { canonicalStudioFlowPagePath } from "@/lib/studio-route-contract";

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
  const {
    map,
    roster,
    update: patch,
    save,
    reload,
    dirty,
    saving,
    loading,
    loadError,
    activeResourceKey,
    profileReady,
    focus,
  } = useNpcProfileAuthoring({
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

  const allKeys = useMemo(() => roster.map((item) => item.resourceKey), [roster]);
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
    const target =
      focus === null ? roster[0] : roster.find((item) => item.resourceKey === focus || item.pageResourceKey === focus);
    setSelected(target?.resourceKey ?? null);
  }, [
    allKeys,
    authoringWorldKey,
    dirty,
    loading,
    pendingDeletedId,
    roster,
    searchParams,
    selected,
    selectedWorldKey,
    worldCatalog.isPending,
  ]);

  function patchInhabitant(moduleId: string, index: number, fields: OverridePatch) {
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
    patch((prev) => withoutMarker(prev, marker.id));
    try {
      await save();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("deleteFailed"));
      return;
    }
    setPendingDeletedId(null);
    setDirtyHandle(null);
    toast.success(t("deleted", { name: marker.label }));
  }

  function reset(moduleId: string, index: number) {
    setDirtyHandle(keyOf(moduleId, index));
    patch((prev: WorldMap) => withInhabitantReset(prev, moduleId, index));
  }

  const selPoint = findPointForSelection(points, displayedSelected);
  const selPointSettings = selPoint ? readNpcPoint(selPoint.npc) : null;
  const deletionImpact = useMemo(() => {
    const impact = npcProfilePageImpact(focus);
    const parts = [
      impact && impact.placements > 0 ? t("impactPlacements", { count: impact.placements }) : null,
      impact && impact.dialogues > 0 ? t("impactDialogues", { count: impact.dialogues }) : null,
      impact && impact.interaction > 0 ? t("impactInteraction", { count: impact.interaction }) : null,
    ].filter((part): part is string => part !== null);
    return (name: string) =>
      parts.length > 0
        ? t("deleteDescriptionWith", { name, parts: parts.join(", ") })
        : t("deleteDescription", { name });
  }, [focus, t]);

  const [selModuleId, selIndexRaw] = (displayedSelected ?? "").split("#");
  const selIndex = Number(selIndexRaw);
  const selCrowd = crowds.find((c) => c.moduleId === selModuleId) ?? null;
  const selOverride =
    selCrowd && Number.isFinite(selIndex)
      ? readOverrides(selCrowd.config.inhabitants).find((o) => o.index === selIndex)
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
    const key = allKeys[(base + delta + allKeys.length) % allKeys.length];
    if (key) selectNpc(key);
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
          <NpcRosterActions
            serverId={serverId}
            position={pos}
            total={total}
            profileReady={profileReady}
            selected={displayedSelected}
            groupedRoster={groupedRoster}
            selCrowd={selCrowd}
            selIndex={selIndex}
            selOverride={selOverride}
            selPoint={selPoint}
            onStep={step}
            onSelect={selectNpc}
            onReset={reset}
            onRequestPointDelete={setPointDelete}
          />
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
            interactionsHref={
              focus?.kind === "population" &&
              focus.page &&
              focus.moduleId === selCrowd.moduleId &&
              focus.region.key === selCrowd.zoneKey
                ? canonicalStudioFlowPagePath(serverId, focus.page.body.pageId)
                : regionPanelHref(serverId, authoringWorldKey, selCrowd.zoneId)
            }
            patrolAnchor={selCrowd.patrolAnchor}
            patrolMap={map}
            patrolPolygon={selCrowd.patrolPolygon}
            worldKey={authoringWorldKey}
            onPatch={(patch) => patchInhabitant(selCrowd.moduleId, selIndex, patch)}
          />
        ) : (
          <p className="text-muted-foreground p-4 text-sm">{t("chooseFromList")}</p>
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
