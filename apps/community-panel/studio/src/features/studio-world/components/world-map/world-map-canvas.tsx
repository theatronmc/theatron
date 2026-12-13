"use client";

import { memo, type ComponentType, type RefObject } from "react";
import type {
  MapTile,
  NpcPosition,
  PlayerPosition,
  RegionCatalogItem,
} from "@apeyron-engineering/shared-types";
import {
  readNpcPoint,
  type MapMarker,
  type MapZone,
  type Tool,
} from "@/features/authoring-kernel/public";
import {
  AuthoredMarkerReachLayer,
  AuthoredMarkersLayer,
  AuthoredRegionsLayer,
  DrawingPreviewLayer,
  GridLayer,
  LiveEntitiesLayer,
  ServerRegionsLayer,
  TerrainLayer,
  type LiveNpcLayerCapability,
  type LivePlayerLayerCapability,
  type WorldMapDrawing,
} from "./world-map-layers";
import { WorldMapRenderBoundary } from "./world-map-render-boundary";
import { useWorldMapAuthoringSession } from "@/features/studio-world/session/world-map-session-provider";

type Selection = { type: "marker" | "zone"; id: string } | null;

type AuthoredNpcMarkerProps = {
  serverId: string;
  marker: MapMarker;
  r: number;
  strokeW: number;
  sel: boolean;
};

type SharedInteraction = {
  onSelectRegion: (zoneId: string) => void;
  onMarkerPointerDown: (
    event: React.PointerEvent<SVGGElement>,
    markerId: string,
  ) => void;
};

export type OperatorWorldMapCanvasCapability = SharedInteraction & {
  kind: "operator";
  players: PlayerPosition[];
  npcs: NpcPosition[];
  authoredNpcByKey: ReadonlyMap<string, ReturnType<typeof readNpcPoint>>;
  playerDrag: { x: number; z: number } | null;
  player: LivePlayerLayerCapability;
  npc: LiveNpcLayerCapability;
};

export type AuthoringWorldMapCanvasCapability = SharedInteraction & {
  kind: "authoring";
  tool: Tool;
  selectedVertex: number | null;
  drawing: WorldMapDrawing | null;
  onInsertRegionMidpoint: (zoneId: string, afterIndex: number) => void;
  onVertexLimit: () => void;
  onFocusVertex: (vertexIndex: number) => void;
  onStartVertexDrag: (
    zoneId: string,
    vertexIndex: number,
    event: React.PointerEvent<SVGCircleElement>,
  ) => void;
  onCompleteDrawing: () => void;
};

export type WorldMapCanvasCapability =
  | OperatorWorldMapCanvasCapability
  | AuthoringWorldMapCanvasCapability;

export type WorldMapCanvasProps = {
  serverId: string;
  viewBox: { x: number; z: number; w: number; h: number };
  worldPerPx: number;
  markerR: number;
  gridStep: number;
  tiles: MapTile[];
  imageFormat: string | null;
  serverRegions: Array<
    Pick<RegionCatalogItem, "providerId" | "type" | "vertices">
  >;
  zones: MapZone[];
  markers: MapMarker[];
  selection: Selection;
  liveNpcKeys: ReadonlySet<string>;
  AuthoredNpcMarkerComponent: ComponentType<AuthoredNpcMarkerProps>;
  svgRef: RefObject<SVGSVGElement | null>;
  onPointerDown: React.PointerEventHandler<SVGSVGElement>;
  onPointerMove: React.PointerEventHandler<SVGSVGElement>;
  onPointerEnd: React.PointerEventHandler<SVGSVGElement>;
  onPointerLeave: React.PointerEventHandler<SVGSVGElement>;
  onWheel: React.WheelEventHandler<SVGSVGElement>;
  capability: WorldMapCanvasCapability;
};

const EMPTY_MARKERS: MapMarker[] = [];
const EMPTY_ZONES: MapZone[] = [];

export const AuthoringSessionWorldMapCanvas = memo(
  function AuthoringSessionWorldMapCanvas(
    props: Omit<WorldMapCanvasProps, "markers" | "zones"> & {
      capability: AuthoringWorldMapCanvasCapability;
    },
  ) {
    const markers = useWorldMapAuthoringSession(
      (state) => state.draft?.markers ?? EMPTY_MARKERS,
    );
    const zones = useWorldMapAuthoringSession(
      (state) => state.draft?.zones ?? EMPTY_ZONES,
    );
    return <WorldMapCanvas {...props} markers={markers} zones={zones} />;
  },
);

export const WorldMapCanvas = memo(function WorldMapCanvas({
  serverId,
  viewBox,
  worldPerPx,
  markerR,
  gridStep,
  tiles,
  imageFormat,
  serverRegions,
  zones,
  markers,
  selection,
  liveNpcKeys,
  AuthoredNpcMarkerComponent,
  svgRef,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
  onPointerLeave,
  onWheel,
  capability,
}: WorldMapCanvasProps) {
  const authoring = capability.kind === "authoring";
  const tool = authoring ? capability.tool : "select";
  return (
    <WorldMapRenderBoundary name="canvas">
      <svg
        ref={svgRef}
        data-world-map-canvas={capability.kind}
        className="size-full touch-none"
        viewBox={`${viewBox.x} ${viewBox.z} ${viewBox.w} ${viewBox.h}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ cursor: !authoring || tool === "select" ? "grab" : "crosshair" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={onPointerLeave}
        onWheel={onWheel}
      >
        {imageFormat ? (
          <TerrainLayer tiles={tiles} imageFormat={imageFormat} vb={viewBox} />
        ) : null}
        <GridLayer vb={viewBox} step={gridStep} />
        <ServerRegionsLayer regions={serverRegions} worldPerPx={worldPerPx} />
        <AuthoredRegionsLayer
          zones={zones}
          selection={selection}
          editable={authoring}
          selectedVertex={authoring ? capability.selectedVertex : null}
          worldPerPx={worldPerPx}
          onSelect={capability.onSelectRegion}
          onInsertMidpoint={authoring ? capability.onInsertRegionMidpoint : ignoreInteraction}
          onVertexLimit={authoring ? capability.onVertexLimit : undefined}
          onFocusVertex={authoring ? capability.onFocusVertex : undefined}
          onStartVertexDrag={authoring ? capability.onStartVertexDrag : ignoreInteraction}
        />
        {authoring ? (
          <DrawingPreviewLayer
            drawing={capability.drawing}
            worldPerPx={worldPerPx}
            onComplete={capability.onCompleteDrawing}
          />
        ) : null}
        <AuthoredMarkerReachLayer
          markers={markers}
          selection={selection}
          mode={capability.kind}
          liveNpcKeys={liveNpcKeys}
          worldPerPx={worldPerPx}
        />
        <AuthoredMarkersLayer
          serverId={serverId}
          markers={markers}
          selection={selection}
          mode={capability.kind}
          liveNpcKeys={liveNpcKeys}
          readOnly={!authoring}
          tool={tool}
          markerR={markerR}
          worldPerPx={worldPerPx}
          NpcMarkerComponent={AuthoredNpcMarkerComponent}
          onPointerDown={capability.onMarkerPointerDown}
        />
        {!authoring ? (
          <LiveEntitiesLayer
            enabled
            serverId={serverId}
            players={capability.players}
            npcs={capability.npcs}
            authoredNpcByKey={capability.authoredNpcByKey}
            playerDrag={capability.playerDrag}
            markerR={markerR}
            worldPerPx={worldPerPx}
            playerCapability={capability.player}
            npcCapability={capability.npc}
          />
        ) : null}
      </svg>
    </WorldMapRenderBoundary>
  );
});

function ignoreInteraction() {}
