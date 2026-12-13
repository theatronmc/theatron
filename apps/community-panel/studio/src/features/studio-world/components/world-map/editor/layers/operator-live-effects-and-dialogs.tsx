import { memo, useEffect, useMemo } from "react";
import { type PlayerPosition } from "@apeyron-engineering/shared-types";
import { type WorldMap, readNpcPoint } from "@/features/authoring-kernel/public";
import { liveNpcKey, playerKey } from "@/features/studio-world/components/world-map/map-legend/legend-model";
import { PlayerDetailsSheet } from "@/features/studio-world/components/world-map/player-details-sheet";
import { NpcDetailsSheet } from "@/features/studio-world/components/world-map/npc-details-sheet";
import { isNear, type PlayerOverride } from "@/features/studio-world/components/world-map/teleport-drag";
import { useWorldMapViewportActions } from "@/features/studio-world/components/world-map/world-map-viewport-controller";
import { WorldMapRenderBoundary } from "@/features/studio-world/components/world-map/world-map-render-boundary";
import { useWorldMapLivePresence } from "@/features/studio-world/components/world-map/world-map-live-presence";
import { npcSheetPath } from "@/lib/studio-route-contract";

export const OperatorLiveEffectsAndDialogs = memo(
  function OperatorLiveEffectsAndDialogs({
    serverId,
    selectedWorldKey,
    map,
    liveFocus,
    moderateKey,
    npcModerateKey,
    playerDrag,
    pendingTeleport,
    canModerate,
    moderationAvailable,
    onCloseModeration,
    onCloseNpc,
    onAbortPlayerDrag,
    onReleaseTeleport,
  }: {
    serverId: string;
    selectedWorldKey: string | null;
    map: WorldMap;
    liveFocus: { kind: "player" | "liveNpc"; key: string } | null;
    moderateKey: string | null;
    npcModerateKey: string | null;
    playerDrag: PlayerOverride | null;
    pendingTeleport: {
      key: string;
      player: PlayerPosition;
      x: number;
      z: number;
      sent: boolean;
    } | null;
    canModerate: boolean;
    moderationAvailable: boolean;
    onCloseModeration: () => void;
    onCloseNpc: () => void;
    onAbortPlayerDrag: () => void;
    onReleaseTeleport: () => void;
  }) {
    const viewport = useWorldMapViewportActions();
    const storedPlayers = useWorldMapLivePresence((state) => state.players);
    const storedNpcs = useWorldMapLivePresence((state) => state.npcs);
    const playersSource = storedPlayers;
    const npcsSource = storedNpcs;
    const players = useMemo(
      () =>
        playersSource.filter(
          (player) => !selectedWorldKey || player.world === selectedWorldKey,
        ),
      [playersSource, selectedWorldKey],
    );
    const npcs = useMemo(
      () =>
        npcsSource.filter(
          (npc) => !selectedWorldKey || npc.world === selectedWorldKey,
        ),
      [npcsSource, selectedWorldKey],
    );
    useEffect(() => {
      if (!liveFocus || !viewport.isFollowing() || viewport.isAnimating()) return;
      const entity = liveFocus.kind === "player"
        ? players.find((player) => playerKey(player) === liveFocus.key)
        : npcs.find((npc) => liveNpcKey(npc) === liveFocus.key);
      if (entity) viewport.animateTo(entity.x, entity.z, viewport.getView().span);
    }, [liveFocus, npcs, players, viewport]);
    useEffect(() => {
      if (
        playerDrag &&
        !players.some((player) => playerKey(player) === playerDrag.key)
      ) {
        onAbortPlayerDrag();
      }
    }, [onAbortPlayerDrag, playerDrag, players]);
    useEffect(() => {
      if (!pendingTeleport?.sent) return;
      const live = players.find(
        (player) => playerKey(player) === pendingTeleport.key,
      );
      if (live && isNear(live, pendingTeleport, 3)) onReleaseTeleport();
    }, [onReleaseTeleport, pendingTeleport, players]);
    const selectedLiveNpc = npcModerateKey
      ? npcs.find((npc) => liveNpcKey(npc) === npcModerateKey) ?? null
      : null;
    const selectedAuthoredMarker = selectedLiveNpc?.key
      ? map.markers.find(
          (marker) => marker.kind === "npc" && marker.key === selectedLiveNpc.key,
        ) ?? null
      : null;
    const selectedAuthoredNpc = selectedAuthoredMarker
      ? readNpcPoint(selectedAuthoredMarker.npc)
      : null;
    const npcStudioHref = selectedAuthoredMarker?.npcPage
      ? npcSheetPath(serverId, selectedWorldKey ?? "world", selectedAuthoredMarker.npcPage)
      : undefined;
    return (
      <WorldMapRenderBoundary name="live-detail">
        {moderateKey ? (
          <PlayerDetailsSheet
            serverId={serverId}
            player={
              players.find((player) => playerKey(player) === moderateKey) ?? null
            }
            canModerate={canModerate}
            canReadInventory={moderationAvailable}
            modal={false}
            onClose={onCloseModeration}
          />
        ) : null}
        {npcModerateKey ? (
          <NpcDetailsSheet
            serverId={serverId}
            npc={selectedLiveNpc}
            authored={selectedAuthoredNpc}
            studioHref={npcStudioHref}
            modal={false}
            onClose={onCloseNpc}
          />
        ) : null}
      </WorldMapRenderBoundary>
    );
  },
);
