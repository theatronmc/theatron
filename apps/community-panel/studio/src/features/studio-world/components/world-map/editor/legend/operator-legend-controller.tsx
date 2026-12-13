import { memo, useMemo } from "react";
import { useWorldMapLivePresence } from "@/features/studio-world/components/world-map/world-map-live-presence";
import { WorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/world-map-legend-controller";

export const OperatorWorldMapLegendController = memo(
  function OperatorWorldMapLegendController({
    selectedWorldKey,
    ...props
  }: Omit<
    React.ComponentProps<typeof WorldMapLegendController>,
    "mode" | "players" | "liveNpcs"
  > & {
    selectedWorldKey: string | null;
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
    const liveNpcs = useMemo(
      () =>
        npcsSource.filter(
          (npc) => !selectedWorldKey || npc.world === selectedWorldKey,
        ),
      [npcsSource, selectedWorldKey],
    );
    return (
      <WorldMapLegendController
        {...props}
        mode="operator"
        players={players}
        liveNpcs={liveNpcs}
      />
    );
  },
);
