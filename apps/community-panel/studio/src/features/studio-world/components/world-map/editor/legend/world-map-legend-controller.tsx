import { memo, useCallback, useEffect, useMemo, type MutableRefObject } from "react";
import { type NpcPosition, type PlayerPosition } from "@apeyron-engineering/shared-types";
import { EMPTY_MAP, readPoi, FOCUS_MAP_VIEWPORT_SPAN } from "@/features/authoring-kernel/public";
import { useSound } from "@/components/ui/sound";
import { buildCategories, liveNpcKey, playerKey, type LegendItem, type TargetRef } from "@/features/studio-world/components/world-map/map-legend/legend-model";
import { useLegendNav } from "@/features/studio-world/components/world-map/map-legend/use-legend-nav";
import { MapLegendOverlay } from "@/features/studio-world/components/world-map/map-legend/map-legend-overlay";
import { useWorldMapViewportActions } from "@/features/studio-world/components/world-map/world-map-viewport-controller";
import { WorldMapRenderBoundary } from "@/features/studio-world/components/world-map/world-map-render-boundary";
import type { Selection } from "@/features/studio-world/components/world-map/editor/editor-model";

export const WorldMapLegendController = memo(function WorldMapLegendController({
  serverId,
  mode,
  map,
  players,
  liveNpcs,
  selection,
  onSelection,
  onLiveFocus,
  onModeratePlayer,
  onOpenNpc,
  play,
  keyDownRef,
}: {
  serverId: string;
  mode: "operator" | "authoring";
  map: typeof EMPTY_MAP;
  players: PlayerPosition[];
  liveNpcs: NpcPosition[];
  selection: Selection;
  onSelection: (selection: Selection) => void;
  onLiveFocus: (
    focus: { kind: "player" | "liveNpc"; key: string } | null,
  ) => void;
  onModeratePlayer: (key: string) => void;
  onOpenNpc: (key: string) => void;
  play: ReturnType<typeof useSound>["play"];
  keyDownRef: MutableRefObject<
    (event: React.KeyboardEvent<HTMLDivElement>) => void
  >;
}) {
  const viewport = useWorldMapViewportActions();
  const categories = useMemo(
    () => buildCategories(map, players, liveNpcs, mode),
    [liveNpcs, map, mode, players],
  );
  const resolveLiveEntity = useCallback(
    (ref: { kind: "player" | "liveNpc"; key: string }) =>
      ref.kind === "player"
        ? players.find((player) => playerKey(player) === ref.key) ?? null
        : liveNpcs.find((npc) => liveNpcKey(npc) === ref.key) ?? null,
    [liveNpcs, players],
  );
  const onTarget = useCallback(
    (item: LegendItem | null) => {
      const ref: TargetRef | undefined = item?.ref;
      if (!ref) {
        onSelection(null);
        onLiveFocus(null);
        viewport.setFollowing(false);
        return;
      }
      if (ref.kind === "player" || ref.kind === "liveNpc") {
        onSelection(null);
        onLiveFocus({ kind: ref.kind, key: ref.key });
        viewport.setFollowing(true);
        const entity = resolveLiveEntity(ref);
        if (entity) viewport.focusPoint(entity.x, entity.z, FOCUS_MAP_VIEWPORT_SPAN);
        return;
      }
      onLiveFocus(null);
      viewport.setFollowing(false);
      if (ref.kind === "marker") {
        const marker = map.markers.find((candidate) => candidate.id === ref.id);
        onSelection({ type: "marker", id: ref.id });
        if (marker) viewport.focusPoint(marker.x, marker.z, FOCUS_MAP_VIEWPORT_SPAN);
      } else {
        const zone = map.zones.find((candidate) => candidate.id === ref.id);
        onSelection({ type: "zone", id: ref.id });
        if (zone) viewport.fitBounds(zone.x1, zone.z1, zone.x2, zone.z2);
      }
    },
    [map.markers, map.zones, onLiveFocus, onSelection, resolveLiveEntity, viewport],
  );
  const onCommit = useCallback(
    (item: LegendItem | null) => {
      const ref: TargetRef | undefined = item?.ref;
      if (!ref) return;
      if (ref.kind === "player" || ref.kind === "liveNpc") {
        onSelection(null);
        onLiveFocus({ kind: ref.kind, key: ref.key });
        viewport.setFollowing(true);
        const entity = resolveLiveEntity(ref);
        if (entity) viewport.focusPoint(entity.x, entity.z, 60);
        if (mode === "operator" && ref.kind === "player")
          onModeratePlayer(ref.key);
        if (mode === "operator" && ref.kind === "liveNpc") onOpenNpc(ref.key);
        return;
      }
      if (ref.kind === "marker") {
        const marker = map.markers.find((candidate) => candidate.id === ref.id);
        if (!marker) return;
        const span = marker.kind === "poi" ? readPoi(marker.poi).radius * 4 : 60;
        onSelection({ type: "marker", id: ref.id });
        viewport.focusPoint(marker.x, marker.z, span);
      } else {
        const zone = map.zones.find((candidate) => candidate.id === ref.id);
        if (!zone) return;
        onSelection({ type: "zone", id: ref.id });
        viewport.fitBounds(zone.x1, zone.z1, zone.x2, zone.z2, 1.08);
      }
    },
    [
      map.markers,
      map.zones,
      mode,
      onLiveFocus,
      onModeratePlayer,
      onOpenNpc,
      onSelection,
      resolveLiveEntity,
      viewport,
    ],
  );
  const onEscape = useCallback(() => {
    onSelection(null);
    onLiveFocus(null);
    viewport.setFollowing(false);
  }, [onLiveFocus, onSelection, viewport]);
  const nav = useLegendNav({
    categories,
    onTarget,
    onCommit,
    onEscape,
    play,
    autoTargetOnInit: mode === "operator",
  });
  const handleKeyDown = nav.handleKeyDown;
  useEffect(() => {
    keyDownRef.current = handleKeyDown;
    return () => {
      if (keyDownRef.current === handleKeyDown)
        keyDownRef.current = () => undefined;
    };
  }, [handleKeyDown, keyDownRef]);
  const { syncActive } = nav;
  useEffect(() => {
    if (!selection) return;
    syncActive(
      selection.type === "marker"
        ? { kind: "marker", id: selection.id }
        : { kind: "zone", id: selection.id },
    );
  }, [selection, syncActive]);
  return (
    <WorldMapRenderBoundary name="legend">
      <MapLegendOverlay serverId={serverId} nav={nav} />
    </WorldMapRenderBoundary>
  );
});
