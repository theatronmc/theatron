import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { STUDIO_TOUR, useStudioTourCopy } from "@/components/tour/studio-tour";
import { useGuidedTour } from "@/components/tour/use-guided-tour";
import { type PlayerPosition } from "@apeyron-engineering/shared-types";
import { type Tool, type ZoneKind, useWorldDisplayName, type PolygonVertex } from "@/features/authoring-kernel/public";
import { useAuthorization } from "@/components/auth/authorization";
import { useServerLink } from "@/api/server-runtime";
import { useSound } from "@/components/ui/sound";
import { type PlayerOverride } from "@/features/studio-world/components/world-map/teleport-drag";
import { useWorldMapViewportActions } from "@/features/studio-world/components/world-map/world-map-viewport-controller";
import { type RegionAuthoringSection } from "@/features/studio-world/components/world-map/region-authoring-actions";
import { useWorldMapLivePresenceStore } from "@/features/studio-world/components/world-map/world-map-live-presence";
import type { RenderControlIntent } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";

export function useMapToolState({ composition, serverId }: Pick<WorldMapWorkspaceProps, "composition" | "serverId">) {
  const t = useTranslations("MapEditor");
  const tTeleport = useTranslations("MapTeleport");
  const worldName = useWorldDisplayName();
  const readOnly = composition.kind === "operator";
  const { isWorkspaceAdmin, isSupportMode } = useAuthorization();
  const link = useServerLink(serverId, { refetchInterval: 2000 });
  const tour = useGuidedTour({
    definition: STUDIO_TOUR,
    copy: useStudioTourCopy(),
    serverId,
    canEdit: !readOnly && !isSupportMode,
  });
  const moderationAvailable = link.data?.moduleHealth?.loaded.includes("moderation") === true;
  const canModerate = isWorkspaceAdmin && moderationAvailable;
  const router = useRouter();
  const mapBoxRef = useRef<HTMLDivElement | null>(null);
  const viewport = useWorldMapViewportActions();
  const livePresenceStore = useWorldMapLivePresenceStore();
  const { svgRef } = viewport;
  const { play } = useSound();

  const [tool, setTool] = useState<Tool>("select");
  const [drawing, setDrawing] = useState<{
    kind: ZoneKind;
    vertices: PolygonVertex[];
    cursor: PolygonVertex | null;
  } | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [liveFocus, setLiveFocus] = useState<{
    kind: "player" | "liveNpc";
    key: string;
  } | null>(null);
  const [moderateKey, setModerateKey] = useState<string | null>(null);
  const [npcModerateKey, setNpcModerateKey] = useState<string | null>(null);
  const openPlayerDetails = useCallback((key: string) => {
    setNpcModerateKey(null);
    setModerateKey(key);
  }, []);
  const openNpcDetails = useCallback((key: string) => {
    setModerateKey(null);
    setNpcModerateKey(key);
  }, []);
  const [playerDrag, setPlayerDrag] = useState<PlayerOverride | null>(null);
  const [pendingTeleport, setPendingTeleport] = useState<{
    key: string;
    player: PlayerPosition;
    x: number;
    z: number;
    sent: boolean;
  } | null>(null);
  const [openingAuthoring, setOpeningAuthoring] = useState<
    { type: "marker"; id: string } | { type: "zone"; id: string; section: RegionAuthoringSection } | null
  >(null);
  const [patrolMarkerId, setPatrolMarkerId] = useState<string | null>(null);
  const [renderConfirm, setRenderConfirm] = useState<"full" | "cancel" | null>(null);
  const [pendingRenderIntent, setPendingRenderIntent] = useState<RenderControlIntent | null>(null);
  const [unresolvedOpen, setUnresolvedOpen] = useState(false);
  const [reassignmentTargets, setReassignmentTargets] = useState<Record<string, string>>({});

  return {
    t,
    tTeleport,
    worldName,
    readOnly,
    link,
    tour,
    moderationAvailable,
    canModerate,
    router,
    mapBoxRef,
    viewport,
    livePresenceStore,
    svgRef,
    play,
    tool,
    setTool,
    drawing,
    setDrawing,
    selectedVertex,
    setSelectedVertex,
    liveFocus,
    setLiveFocus,
    moderateKey,
    setModerateKey,
    npcModerateKey,
    setNpcModerateKey,
    openPlayerDetails,
    openNpcDetails,
    playerDrag,
    setPlayerDrag,
    pendingTeleport,
    setPendingTeleport,
    openingAuthoring,
    setOpeningAuthoring,
    patrolMarkerId,
    setPatrolMarkerId,
    renderConfirm,
    setRenderConfirm,
    pendingRenderIntent,
    setPendingRenderIntent,
    unresolvedOpen,
    setUnresolvedOpen,
    reassignmentTargets,
    setReassignmentTargets,
  };
}
