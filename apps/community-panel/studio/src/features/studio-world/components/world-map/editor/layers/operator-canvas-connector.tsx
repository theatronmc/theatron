import { memo, useMemo } from "react";
import { type PlayerPosition } from "@apeyron-engineering/shared-types";
import { type WorldMap, readNpcPoint } from "@/features/authoring-kernel/public";
import { resolveRenderedPlayers, type PlayerOverride } from "@/features/studio-world/components/world-map/teleport-drag";
import { type LiveNpcLayerCapability, type LivePlayerLayerCapability } from "@/features/studio-world/components/world-map/world-map-layers";
import { WorldMapCanvas, type WorldMapCanvasProps } from "@/features/studio-world/components/world-map/world-map-canvas";
import { useWorldMapLivePresence } from "@/features/studio-world/components/world-map/world-map-live-presence";

export const OperatorWorldMapCanvasConnector = memo(
  function OperatorWorldMapCanvasConnector({
    map,
    selectedWorldKey,
    playerDrag,
    pendingTeleport,
    playerCapability,
    npcCapability,
    onSelectRegion,
    onMarkerPointerDown,
    ...canvasProps
  }: Omit<
    WorldMapCanvasProps,
    "zones" | "markers" | "liveNpcKeys" | "capability"
  > & {
    map: WorldMap;
    selectedWorldKey: string | null;
    playerDrag: PlayerOverride | null;
    pendingTeleport: {
      key: string;
      player: PlayerPosition;
      x: number;
      z: number;
      sent: boolean;
    } | null;
    playerCapability: LivePlayerLayerCapability;
    npcCapability: LiveNpcLayerCapability;
    onSelectRegion: (zoneId: string) => void;
    onMarkerPointerDown: (
      event: React.PointerEvent<SVGGElement>,
      markerId: string,
    ) => void;
  }) {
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
    const renderedPlayers = useMemo(
      () => resolveRenderedPlayers(players, playerDrag, pendingTeleport),
      [pendingTeleport, playerDrag, players],
    );
    const liveNpcKeys = useMemo(
      () => new Set(npcs.map((npc) => npc.key).filter((key): key is string => !!key)),
      [npcs],
    );
    const authoredNpcByKey = useMemo(
      () =>
        new Map(
          map.markers
            .filter((marker) => marker.kind === "npc")
            .map((marker) => [marker.key, readNpcPoint(marker.npc)]),
        ),
      [map.markers],
    );
    const capability = useMemo(
      () => ({
        kind: "operator" as const,
        players: renderedPlayers,
        npcs,
        authoredNpcByKey,
        playerDrag,
        player: playerCapability,
        npc: npcCapability,
        onSelectRegion,
        onMarkerPointerDown,
      }),
      [
        authoredNpcByKey,
        npcCapability,
        npcs,
        onMarkerPointerDown,
        onSelectRegion,
        playerCapability,
        playerDrag,
        renderedPlayers,
      ],
    );
    return (
      <WorldMapCanvas
        {...canvasProps}
        zones={map.zones}
        markers={map.markers}
        liveNpcKeys={liveNpcKeys}
        capability={capability}
      />
    );
  },
);
