"use client";

import { memo, type ComponentType } from "react";
import { useTranslations } from "next-intl";
import type {
  MapTile,
  NpcPosition,
  PlayerPosition,
  RegionCatalogItem,
} from "@apeyron-engineering/shared-types";
import { minecraftColorCss } from "@/lib/minecraft-colors";
import {
  polygonsInHitOrder,
  type PolygonVertex,
  readNpcPoint,
  readPoi,
  type MapMarker,
  type MapZone,
  type Tool,
  type ZoneKind,
} from "@/features/authoring-kernel/public";
import { WorldMapRenderBoundary } from "./world-map-render-boundary";

export const REGION_PRESET_COLOR: Record<ZoneKind, string> = {
  pvp: "var(--destructive)",
  safe: "var(--primary)",
  protected: "var(--status-pending)",
  region:
    "color-mix(in oklab, var(--status-online) 58%, var(--background))",
};

export const MARKER_COLOR = {
  npc: "var(--primary)",
  poi: "var(--status-pending)",
  spawn: "var(--status-online)",
} as const;

const REGION_HANDLE_COLOR = "var(--primary)";
export const REGION_VERTEX_STYLE = {
  cursor: "move",
  outline: "none",
} as const;
export const SERVER_REGION_STYLE = {
  pointerEvents: "none",
} as const;

export function resolveRegionColor(
  zone: Pick<MapZone, "kind" | "color">,
): string {
  return zone.color
    ? minecraftColorCss(zone.color)
    : REGION_PRESET_COLOR[zone.kind];
}

export function visibleAuthoredMarkers(
  markers: MapMarker[],
  mode: "operator" | "authoring",
  liveNpcKeys: ReadonlySet<string>,
): MapMarker[] {
  if (mode === "authoring") return markers;
  return markers.filter(
    (marker) => marker.kind !== "npc" || !liveNpcKeys.has(marker.key),
  );
}

type AuthoredNpcMarkerProps = {
  serverId: string;
  marker: MapMarker;
  r: number;
  strokeW: number;
  sel: boolean;
};

type LivePlayerMarkerProps = {
  serverId: string;
  player: PlayerPosition;
  r: number;
  worldPerPx: number;
  onTap?: (key: string) => void;
  draggable?: boolean;
  toWorld?: (clientX: number, clientY: number) => { x: number; z: number };
  onDragStart?: (key: string, world: { x: number; z: number }) => void;
  onDragMove?: (world: { x: number; z: number }) => void;
  onDrop?: () => void;
  onDragCancel?: () => void;
  highlighted?: boolean;
};

type LiveNpcMarkerProps = {
  serverId: string;
  npc: NpcPosition;
  authored?: ReturnType<typeof readNpcPoint>;
  r: number;
  worldPerPx: number;
  onOpen?: (key: string) => void;
  highlighted?: boolean;
};

export type LivePlayerLayerCapability = {
  MarkerComponent: ComponentType<LivePlayerMarkerProps>;
  toWorld: (clientX: number, clientY: number) => { x: number; z: number };
  onTap: (key: string) => void;
  onDragStart: (key: string, world: { x: number; z: number }) => void;
  onDragMove: (world: { x: number; z: number }) => void;
  onDrop: () => void;
  onDragCancel: () => void;
  highlightedKey?: string | null;
};

export type LiveNpcLayerCapability = {
  MarkerComponent: ComponentType<LiveNpcMarkerProps>;
  onOpen: (key: string) => void;
  highlightedKey?: string | null;
};

export const LiveEntitiesLayer = memo(function LiveEntitiesLayer({
  enabled,
  serverId,
  players,
  npcs,
  authoredNpcByKey,
  playerDrag,
  markerR,
  worldPerPx,
  playerCapability,
  npcCapability,
}: {
  enabled: boolean;
  serverId: string;
  players: PlayerPosition[];
  npcs: NpcPosition[];
  authoredNpcByKey: ReadonlyMap<string, ReturnType<typeof readNpcPoint>>;
  playerDrag: { x: number; z: number } | null;
  markerR: number;
  worldPerPx: number;
  playerCapability: LivePlayerLayerCapability;
  npcCapability: LiveNpcLayerCapability;
}) {
  if (!enabled) return null;
  const PlayerMarkerComponent = playerCapability.MarkerComponent;
  const NpcMarkerComponent = npcCapability.MarkerComponent;
  return (
    <WorldMapRenderBoundary name="live-entities">
      <g data-world-map-layer="live-entities">
        {players.map((player) => (
          <PlayerMarkerComponent
            key={player.uuid ?? player.name}
            serverId={serverId}
            player={player}
            r={markerR}
            worldPerPx={worldPerPx}
            onTap={playerCapability.onTap}
            draggable
            toWorld={playerCapability.toWorld}
            onDragStart={playerCapability.onDragStart}
            onDragMove={playerCapability.onDragMove}
            onDrop={playerCapability.onDrop}
            onDragCancel={playerCapability.onDragCancel}
            highlighted={(player.uuid ?? player.name) === playerCapability.highlightedKey}
          />
        ))}
        {playerDrag ? (
          <DropTarget
            x={playerDrag.x}
            z={playerDrag.z}
            r={markerR}
            worldPerPx={worldPerPx}
          />
        ) : null}
        {npcs.map((npc) => (
          <NpcMarkerComponent
            key={npc.key ?? npc.name}
            serverId={serverId}
            npc={npc}
            authored={npc.key ? authoredNpcByKey.get(npc.key) : undefined}
            r={markerR}
            worldPerPx={worldPerPx}
            onOpen={npcCapability.onOpen}
            highlighted={(npc.key ?? npc.name) === npcCapability.highlightedKey}
          />
        ))}
      </g>
    </WorldMapRenderBoundary>
  );
});

function DropTarget({
  x,
  z,
  r,
  worldPerPx,
}: {
  x: number;
  z: number;
  r: number;
  worldPerPx: number;
}) {
  const ring = r * 1.6;
  const arm = r * 1.1;
  const color = "var(--primary)";
  return (
    <g style={{ pointerEvents: "none" }}>
      <circle
        cx={x}
        cy={z}
        r={ring}
        fill={color}
        fillOpacity={0.12}
        stroke={color}
        strokeOpacity={0.9}
        strokeWidth={worldPerPx * 1.5}
      />
      <line
        x1={x - arm}
        y1={z}
        x2={x + arm}
        y2={z}
        stroke={color}
        strokeWidth={worldPerPx}
      />
      <line
        x1={x}
        y1={z - arm}
        x2={x}
        y2={z + arm}
        stroke={color}
        strokeWidth={worldPerPx}
      />
    </g>
  );
}

export const AuthoredMarkerReachLayer = memo(
  function AuthoredMarkerReachLayer({
    markers,
    selection,
    mode,
    liveNpcKeys,
    worldPerPx,
  }: {
    markers: MapMarker[];
    selection: { type: "marker" | "zone"; id: string } | null;
    mode: "operator" | "authoring";
    liveNpcKeys: ReadonlySet<string>;
    worldPerPx: number;
  }) {
    return (
      <WorldMapRenderBoundary name="authored-marker-reach">
        <g data-world-map-layer="authored-marker-reach">
          {markers.map((marker) => {
            const selected =
              selection?.type === "marker" && selection.id === marker.id;
            if (!selected) return null;
            if (marker.kind === "poi") {
              const radius = readPoi(marker.poi).radius;
              return (
                <circle
                  key={`reach-${marker.id}`}
                  cx={marker.x}
                  cy={marker.z}
                  r={radius}
                  fill={MARKER_COLOR.poi}
                  fillOpacity={0.08}
                  stroke={MARKER_COLOR.poi}
                  strokeOpacity={0.45}
                  strokeWidth={worldPerPx}
                  style={{ pointerEvents: "none" }}
                />
              );
            }
            if (marker.kind !== "npc") return null;
            if (mode === "operator" && liveNpcKeys.has(marker.key)) return null;
            const npc = readNpcPoint(marker.npc);
            if (npc.movement !== "roam") return null;
            return (
              <rect
                key={`reach-${marker.id}`}
                x={marker.x - npc.roamRadius}
                y={marker.z - npc.roamRadius}
                width={npc.roamRadius * 2}
                height={npc.roamRadius * 2}
                fill={MARKER_COLOR.npc}
                fillOpacity={0.07}
                stroke={MARKER_COLOR.npc}
                strokeOpacity={0.4}
                strokeWidth={worldPerPx}
                strokeDasharray={`${worldPerPx * 4} ${worldPerPx * 3}`}
                style={{ pointerEvents: "none" }}
              />
            );
          })}
        </g>
      </WorldMapRenderBoundary>
    );
  },
);

export const AuthoredMarkersLayer = memo(function AuthoredMarkersLayer({
  serverId,
  markers,
  selection,
  mode,
  liveNpcKeys,
  readOnly,
  tool,
  markerR,
  worldPerPx,
  NpcMarkerComponent,
  onPointerDown,
}: {
  serverId: string;
  markers: MapMarker[];
  selection: { type: "marker" | "zone"; id: string } | null;
  mode: "operator" | "authoring";
  liveNpcKeys: ReadonlySet<string>;
  readOnly: boolean;
  tool: Tool;
  markerR: number;
  worldPerPx: number;
  NpcMarkerComponent: ComponentType<AuthoredNpcMarkerProps>;
  onPointerDown: (
    event: React.PointerEvent<SVGGElement>,
    markerId: string,
  ) => void;
}) {
  return (
    <WorldMapRenderBoundary name="authored-markers">
      <g data-world-map-layer="authored-markers">
        {visibleAuthoredMarkers(markers, mode, liveNpcKeys).map((marker) => {
          const selected =
            selection?.type === "marker" && selection.id === marker.id;
          const labelY = marker.z - markerR * 1.8;
          return (
            <g
              key={marker.id}
              onPointerDown={(event) => onPointerDown(event, marker.id)}
              style={{
                cursor: readOnly
                  ? "pointer"
                  : tool === "select"
                    ? "grab"
                    : "pointer",
              }}
            >
              {marker.kind === "npc" ? (
                <NpcMarkerComponent
                  serverId={serverId}
                  marker={marker}
                  r={markerR}
                  strokeW={worldPerPx * 1.5}
                  sel={selected}
                />
              ) : (
                <MarkerBadge
                  x={marker.x}
                  z={marker.z}
                  r={markerR}
                  color={MARKER_COLOR[marker.kind]}
                  sel={selected}
                />
              )}
              <text
                x={marker.x}
                y={labelY}
                textAnchor="middle"
                fill="var(--foreground)"
                fontSize={14 * worldPerPx}
                style={{ pointerEvents: "none", userSelect: "none" }}
              >
                {marker.label}
              </text>
            </g>
          );
        })}
      </g>
    </WorldMapRenderBoundary>
  );
});

function MarkerBadge({
  x,
  z,
  r,
  color,
  sel,
}: {
  x: number;
  z: number;
  r: number;
  color: string;
  sel: boolean;
}) {
  return (
    <g>
      {sel ? (
        <circle
          cx={x}
          cy={z}
          r={r * 1.7}
          fill="none"
          stroke={color}
          strokeWidth={r * 0.28}
          strokeOpacity={0.8}
        />
      ) : null}
      <circle cx={x} cy={z} r={r} fill={color} />
      <circle cx={x} cy={z} r={r * 0.34} fill="var(--surface)" />
    </g>
  );
}

export const TerrainLayer = memo(function TerrainLayer({
  tiles,
  imageFormat,
  vb,
}: {
  tiles: MapTile[];
  imageFormat: string;
  vb: { x: number; z: number; w: number; h: number };
}) {
  const maxX = vb.x + vb.w;
  const maxZ = vb.z + vb.h;
  const visibleTiles = tiles.filter(
    (tile) =>
      tile.worldMinX <= maxX &&
      tile.worldMaxX >= vb.x &&
      tile.worldMinZ <= maxZ &&
      tile.worldMaxZ >= vb.z,
  );
  const mime = imageFormat === "jpg" ? "image/jpeg" : `image/${imageFormat}`;
  return (
    <WorldMapRenderBoundary name="terrain">
      <g data-world-map-layer="terrain">
      {visibleTiles.map((tile) => (
        <image
          key={`${tile.level}/${tile.tx}/${tile.ty}`}
          href={`data:${mime};base64,${tile.bytes}`}
          x={tile.worldMinX}
          y={tile.worldMinZ}
          width={tile.worldMaxX - tile.worldMinX + 1}
          height={tile.worldMaxZ - tile.worldMinZ + 1}
          preserveAspectRatio="none"
          opacity={0.9}
          style={{ imageRendering: "pixelated" }}
        />
      ))}
      </g>
    </WorldMapRenderBoundary>
  );
});

export const ServerRegionsLayer = memo(function ServerRegionsLayer({
  regions,
  worldPerPx,
}: {
  regions: Array<
    Pick<RegionCatalogItem, "providerId" | "type" | "vertices">
  >;
  worldPerPx: number;
}) {
  return (
    <WorldMapRenderBoundary name="server-regions">
      <g data-world-map-layer="server-regions">
      {regions.map((region) =>
        region.type === "global" || region.vertices.length < 3 ? null : (
          <polygon
            key={`server-region-${region.providerId}`}
            data-region-id={`server-region-${region.providerId}`}
            points={region.vertices
              .map((vertex) => `${vertex.x},${vertex.z}`)
              .join(" ")}
            fill="var(--status-pending)"
            fillOpacity={0.08}
            stroke="var(--status-pending)"
            strokeWidth={worldPerPx}
            strokeDasharray={`${worldPerPx * 5} ${worldPerPx * 4}`}
            style={SERVER_REGION_STYLE}
          />
        ),
      )}
      </g>
    </WorldMapRenderBoundary>
  );
});

export const GridLayer = memo(function GridLayer({
  vb,
  step,
}: {
  vb: { x: number; z: number; w: number; h: number };
  step: number;
}) {
  const lines: React.ReactNode[] = [];
  const startX = Math.floor(vb.x / step) * step;
  const startZ = Math.floor(vb.z / step) * step;
  const strokeWidth = vb.w / 800;
  for (let x = startX; x <= vb.x + vb.w; x += step) {
    const axis = x === 0;
    lines.push(
      <line
        key={`x${x}`}
        x1={x}
        y1={vb.z}
        x2={x}
        y2={vb.z + vb.h}
        stroke={axis ? "var(--border-strong)" : "var(--border)"}
        strokeWidth={axis ? strokeWidth * 2 : strokeWidth}
        strokeOpacity={axis ? 0.9 : 0.5}
      />,
    );
  }
  for (let z = startZ; z <= vb.z + vb.h; z += step) {
    const axis = z === 0;
    lines.push(
      <line
        key={`z${z}`}
        x1={vb.x}
        y1={z}
        x2={vb.x + vb.w}
        y2={z}
        stroke={axis ? "var(--border-strong)" : "var(--border)"}
        strokeWidth={axis ? strokeWidth * 2 : strokeWidth}
        strokeOpacity={axis ? 0.9 : 0.5}
      />,
    );
  }
  return (
    <WorldMapRenderBoundary name="grid">
      <g data-world-map-layer="grid">{lines}</g>
    </WorldMapRenderBoundary>
  );
});

export const AuthoredRegionsLayer = memo(function AuthoredRegionsLayer({
  zones,
  selection,
  editable,
  selectedVertex,
  worldPerPx,
  onSelect,
  onInsertMidpoint,
  onVertexLimit,
  onFocusVertex,
  onStartVertexDrag,
}: {
  zones: MapZone[];
  selection: { type: "marker" | "zone"; id: string } | null;
  editable: boolean;
  selectedVertex: number | null;
  worldPerPx: number;
  onSelect: (zoneId: string) => void;
  onInsertMidpoint: (zoneId: string, afterIndex: number) => void;
  onVertexLimit?: () => void;
  onFocusVertex?: (vertexIndex: number) => void;
  onStartVertexDrag: (
    zoneId: string,
    vertexIndex: number,
    event: React.PointerEvent<SVGCircleElement>,
  ) => void;
}) {
  return (
    <WorldMapRenderBoundary name="authored-regions">
      <g data-world-map-layer="authored-regions">
      {polygonsInHitOrder(zones).map((zone) => {
        const selected =
          selection?.type === "zone" && selection.id === zone.id;
        const vertices = zone.vertices;
        const regionColor = resolveRegionColor(zone);
        return (
          <g key={zone.id}>
            <polygon
              points={vertices
                .map((vertex) => `${vertex.x},${vertex.z}`)
                .join(" ")}
              fill={regionColor}
              fillOpacity={selected ? 0.3 : 0.2}
              stroke={regionColor}
              strokeOpacity={selected ? 1 : 0.82}
              strokeWidth={worldPerPx * (selected ? 1.75 : 1.25)}
              onPointerDown={(event) => {
                event.stopPropagation();
                onSelect(zone.id);
              }}
              style={{ cursor: "pointer" }}
            />
            {selected && editable ? (
              <SelectionHandlesLayer
                zone={zone}
                selectedVertex={selectedVertex}
                worldPerPx={worldPerPx}
                onInsertMidpoint={onInsertMidpoint}
                onVertexLimit={onVertexLimit}
                onFocusVertex={onFocusVertex}
                onStartVertexDrag={onStartVertexDrag}
              />
            ) : null}
          </g>
        );
      })}
      </g>
    </WorldMapRenderBoundary>
  );
});

export const SelectionHandlesLayer = memo(function SelectionHandlesLayer({
  zone,
  selectedVertex,
  worldPerPx,
  onInsertMidpoint,
  onVertexLimit,
  onFocusVertex,
  onStartVertexDrag,
}: {
  zone: MapZone;
  selectedVertex: number | null;
  worldPerPx: number;
  onInsertMidpoint: (zoneId: string, afterIndex: number) => void;
  onVertexLimit?: () => void;
  onFocusVertex?: (vertexIndex: number) => void;
  onStartVertexDrag: (
    zoneId: string,
    vertexIndex: number,
    event: React.PointerEvent<SVGCircleElement>,
  ) => void;
}) {
  const t = useTranslations("MapLayers");
  const { vertices } = zone;
  return (
    <WorldMapRenderBoundary name="selection-handles">
      <g aria-label={t("editVertices", { region: zone.label })}>
        {vertices.map((vertex, index) => {
          const next = vertices[(index + 1) % vertices.length]!;
          return (
            <circle
              key={`midpoint-${zone.id}-${index}`}
              cx={(vertex.x + next.x) / 2}
              cy={(vertex.z + next.z) / 2}
              r={worldPerPx * 3}
              fill={REGION_HANDLE_COLOR}
              fillOpacity={0.45}
              stroke={REGION_HANDLE_COLOR}
              strokeWidth={worldPerPx * 1.25}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (vertices.length >= 64) {
                  onVertexLimit?.();
                  return;
                }
                onInsertMidpoint(zone.id, index);
              }}
              style={{ cursor: "copy" }}
            />
          );
        })}
        {vertices.map((vertex, index) => (
          <circle
            key={`vertex-${zone.id}-${index}`}
            cx={vertex.x}
            cy={vertex.z}
            r={worldPerPx * (selectedVertex === index ? 5 : 4)}
            fill={REGION_HANDLE_COLOR}
            fillOpacity={selectedVertex === index ? 1 : 0.82}
            stroke={
              selectedVertex === index
                ? "var(--surface)"
                : REGION_HANDLE_COLOR
            }
            strokeWidth={worldPerPx * 1.25}
            tabIndex={0}
            aria-label={t("vertex", { index: index + 1, x: String(vertex.x), z: String(vertex.z) })}
            onFocus={() => onFocusVertex?.(index)}
            onPointerDown={(event) =>
              onStartVertexDrag(zone.id, index, event)
            }
            style={REGION_VERTEX_STYLE}
          />
        ))}
      </g>
    </WorldMapRenderBoundary>
  );
});

export type WorldMapDrawing = {
  kind: ZoneKind;
  vertices: PolygonVertex[];
  cursor: PolygonVertex | null;
};

export const DrawingPreviewLayer = memo(function DrawingPreviewLayer({
  drawing,
  worldPerPx,
  onComplete,
}: {
  drawing: WorldMapDrawing | null;
  worldPerPx: number;
  onComplete: () => void;
}) {
  const t = useTranslations("MapLayers");
  if (!drawing) return null;
  return (
    <WorldMapRenderBoundary name="drawing-preview">
      <g aria-label={t("drawing")} data-world-map-layer="drawing-preview">
      {drawing.vertices.length >= 3 ? (
        <polygon
          points={drawing.vertices
            .map((vertex) => `${vertex.x},${vertex.z}`)
            .join(" ")}
          fill={REGION_PRESET_COLOR[drawing.kind]}
          fillOpacity={0.22}
          stroke="none"
          pointerEvents="none"
        />
      ) : null}
      <polyline
        points={[
          ...drawing.vertices,
          ...(drawing.cursor ? [drawing.cursor] : []),
        ]
          .map((vertex) => `${vertex.x},${vertex.z}`)
          .join(" ")}
        fill="none"
        stroke={REGION_PRESET_COLOR[drawing.kind]}
        strokeOpacity={0.95}
        strokeWidth={worldPerPx * 1.75}
        pointerEvents="none"
      />
      {drawing.vertices.map((vertex, index) => {
        const canComplete = index === 0 && drawing.vertices.length >= 3;
        return (
          <circle
            key={`${vertex.x}:${vertex.z}:${index}`}
            cx={vertex.x}
            cy={vertex.z}
            r={worldPerPx * (index === 0 ? 5 : 4)}
            fill={REGION_HANDLE_COLOR}
            fillOpacity={index === 0 ? 1 : 0.82}
            stroke={index === 0 ? "var(--surface)" : REGION_HANDLE_COLOR}
            strokeWidth={worldPerPx * 1.25}
            pointerEvents={canComplete ? "auto" : "none"}
            tabIndex={canComplete ? 0 : undefined}
            role={canComplete ? "button" : undefined}
            aria-label={
              index === 0 ? t("closeRegion") : undefined
            }
            onPointerDown={
              canComplete
                ? (event) => {
                    event.stopPropagation();
                    onComplete();
                  }
                : undefined
            }
            onKeyDown={
              canComplete
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onComplete();
                    }
                  }
                : undefined
            }
            style={canComplete ? { cursor: "pointer" } : undefined}
          />
        );
      })}
      </g>
    </WorldMapRenderBoundary>
  );
});
