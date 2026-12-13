import { memo, useMemo } from "react";
import { EMPTY_MAP } from "@/features/authoring-kernel/public";
import { useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";
import { WorldMapLegendController } from "@/features/studio-world/components/world-map/editor/legend/world-map-legend-controller";
import { EMPTY_SESSION_MARKERS, EMPTY_SESSION_ZONES, EMPTY_LIVE_PLAYERS, EMPTY_LIVE_NPCS } from "@/features/studio-world/components/world-map/editor/editor-model";

export const AuthoringWorldMapLegendController = memo(
  function AuthoringWorldMapLegendController(
    props: Omit<
      React.ComponentProps<typeof WorldMapLegendController>,
      "mode" | "map" | "players" | "liveNpcs"
    >,
  ) {
    const markers = useWorldMapAuthoringSession(
      (state) => state.draft?.markers ?? EMPTY_SESSION_MARKERS,
    );
    const zones = useWorldMapAuthoringSession(
      (state) => state.draft?.zones ?? EMPTY_SESSION_ZONES,
    );
    const map = useMemo(() => ({ ...EMPTY_MAP, markers, zones }), [markers, zones]);
    return (
      <WorldMapLegendController
        {...props}
        mode="authoring"
        map={map}
        players={EMPTY_LIVE_PLAYERS}
        liveNpcs={EMPTY_LIVE_NPCS}
      />
    );
  },
);
