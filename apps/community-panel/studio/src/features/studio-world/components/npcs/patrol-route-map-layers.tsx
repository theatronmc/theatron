import type { MapTile } from "@apeyron-engineering/shared-types";
import {
  NpcHeadImage,
  type NpcHeadImageValue,
  type MapMarker,
  type PatrolRoute,
  type WorldMap,
  readNpcPoint,
  useNpcHead,
} from "@/features/authoring-kernel/public";

type Viewbox = { x: number; z: number; w: number; h: number };
type PatrolAnchor = { x: number; z: number; label: string };

export function PatrolRouteMapLayers({
  serverId,
  vb,
  gridStep,
  worldPerPx,
  imageFormat,
  visibleTiles,
  zones,
  backgroundMarkers,
  anchorMarker,
  anchor,
  route,
  selectedIndex,
  onPointDown,
}: Readonly<{
  serverId: string;
  vb: Viewbox;
  gridStep: number;
  worldPerPx: number;
  imageFormat: string | null;
  visibleTiles: MapTile[];
  zones: WorldMap["zones"];
  backgroundMarkers: MapMarker[];
  anchorMarker: MapMarker | null;
  anchor: PatrolAnchor;
  route: PatrolRoute;
  selectedIndex: number | null;
  onPointDown: (event: React.PointerEvent<SVGGElement>, index: number) => void;
}>) {
  const markerR = 13 * worldPerPx;
  const pointR = 11 * worldPerPx;
  const orderedLine = route.points.map((point) => `${point.x},${point.z}`).join(" ");
  return (
    <>
      {imageFormat !== null
        ? visibleTiles.map((tile) => (
            <TerrainTile
              key={`${tile.level}/${tile.tx}/${tile.ty}/${tile.rev}`}
              tile={tile}
              imageFormat={imageFormat}
            />
          ))
        : null}
      <Grid vb={vb} step={gridStep} />
      <rect x={vb.x} y={vb.z} width={vb.w} height={vb.h} fill="transparent" />

      {zones.map((zone) => (
        <rect
          key={zone.id}
          x={zone.x1}
          y={zone.z1}
          width={Math.max(1, zone.x2 - zone.x1)}
          height={Math.max(1, zone.z2 - zone.z1)}
          fill="var(--muted-foreground)"
          fillOpacity={0.08}
          stroke="var(--muted-foreground)"
          strokeOpacity={0.28}
          strokeWidth={worldPerPx}
          style={{ pointerEvents: "none" }}
        />
      ))}

      {backgroundMarkers.map((marker) => (
        <g key={marker.id} style={{ pointerEvents: "none" }}>
          {marker.kind === "npc" ? (
            <PatrolNpcHead
              serverId={serverId}
              marker={marker}
              cx={marker.x}
              cz={marker.z}
              r={markerR * 0.84}
              strokeW={worldPerPx * 1.5}
              muted
            />
          ) : (
            <circle cx={marker.x} cy={marker.z} r={markerR * 0.72} fill="var(--muted-foreground)" opacity={0.42} />
          )}
          <text
            x={marker.x}
            y={marker.z - markerR * 1.55}
            textAnchor="middle"
            fill="var(--foreground)"
            fontSize={12 * worldPerPx}
            opacity={marker.kind === "npc" ? 0.72 : 0.58}
          >
            {marker.label}
          </text>
        </g>
      ))}

      <g style={{ pointerEvents: "none" }}>
        <circle cx={anchor.x} cy={anchor.z} r={markerR * 2.05} fill="var(--primary)" opacity={0.15} />
        <PatrolNpcHead
          serverId={serverId}
          marker={anchorMarker}
          cx={anchor.x}
          cz={anchor.z}
          r={markerR}
          strokeW={worldPerPx * 1.8}
        />
        <text
          x={anchor.x}
          y={anchor.z - markerR * 2.55}
          textAnchor="middle"
          fill="var(--foreground)"
          fontSize={13 * worldPerPx}
          fontWeight={700}
        >
          {anchor.label}
        </text>
      </g>

      {route.points.length >= 2 ? (
        <>
          <polyline
            points={orderedLine}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={worldPerPx * 4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1={route.points.at(-1)?.x}
            y1={route.points.at(-1)?.z}
            x2={route.points[0]?.x}
            y2={route.points[0]?.z}
            stroke="var(--primary)"
            strokeWidth={worldPerPx * 2.8}
            strokeDasharray={`${worldPerPx * 8} ${worldPerPx * 7}`}
            opacity={0.75}
          />
        </>
      ) : null}

      {route.points.map((point, index) => (
        <g key={index} className="cursor-grab" onPointerDown={(event) => onPointDown(event, index)}>
          <circle
            cx={point.x}
            cy={point.z}
            r={selectedIndex === index ? pointR * 1.35 : pointR}
            fill="var(--surface)"
            stroke="var(--primary)"
            strokeWidth={worldPerPx * 2.5}
          />
          <text
            x={point.x}
            y={point.z + pointR * 0.36}
            textAnchor="middle"
            fill="var(--foreground)"
            fontSize={12 * worldPerPx}
            fontWeight={700}
            style={{ pointerEvents: "none", userSelect: "none" }}
          >
            {index + 1}
          </text>
        </g>
      ))}
    </>
  );
}

function PatrolNpcHead({
  serverId,
  marker,
  cx,
  cz,
  r,
  strokeW,
  muted = false,
}: Readonly<{
  serverId: string;
  marker: MapMarker | null;
  cx: number;
  cz: number;
  r: number;
  strokeW: number;
  muted?: boolean;
}>) {
  const head = useNpcHead(serverId, marker ? readNpcPoint(marker.npc) : null);
  const size = r * 2.4;
  const opacity = muted ? 0.62 : 1;

  if (!head) {
    return (
      <circle
        cx={cx}
        cy={cz}
        r={r}
        fill="var(--primary)"
        stroke="var(--surface)"
        strokeWidth={strokeW}
        opacity={opacity}
      />
    );
  }

  return (
    <g opacity={opacity}>
      <HeadFace image={head} cx={cx} cz={cz} size={size} strokeW={strokeW} />
    </g>
  );
}

function HeadFace({
  image,
  cx,
  cz,
  size,
  strokeW,
}: Readonly<{
  image: NpcHeadImageValue;
  cx: number;
  cz: number;
  size: number;
  strokeW: number;
}>) {
  const x0 = cx - size / 2;
  const y0 = cz - size / 2;
  return (
    <>
      <rect
        x={x0 - strokeW}
        y={y0 - strokeW}
        width={size + strokeW * 2}
        height={size + strokeW * 2}
        rx={size * 0.12}
        fill="var(--surface)"
        opacity={0.72}
      />
      <NpcHeadImage image={image} x={x0} y={y0} size={size} />
      <rect
        x={x0}
        y={y0}
        width={size}
        height={size}
        rx={size * 0.08}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={strokeW}
      />
    </>
  );
}

export function TerrainTile({ tile, imageFormat }: Readonly<{ tile: MapTile; imageFormat: string }>) {
  const mime = imageFormat === "jpg" ? "image/jpeg" : `image/${imageFormat}`;
  return (
    <image
      href={`data:${mime};base64,${tile.bytes}`}
      x={tile.worldMinX}
      y={tile.worldMinZ}
      width={tile.worldMaxX - tile.worldMinX + 1}
      height={tile.worldMaxZ - tile.worldMinZ + 1}
      preserveAspectRatio="none"
      opacity={0.9}
      style={{ imageRendering: "pixelated" }}
    />
  );
}

export function Grid({ vb, step }: Readonly<{ vb: { x: number; z: number; w: number; h: number }; step: number }>) {
  const lines: React.ReactNode[] = [];
  const startX = Math.floor(vb.x / step) * step;
  const startZ = Math.floor(vb.z / step) * step;
  const sw = (vb.w / 800) * 1;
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
        strokeWidth={axis ? sw * 2 : sw}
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
        strokeWidth={axis ? sw * 2 : sw}
        strokeOpacity={axis ? 0.9 : 0.5}
      />,
    );
  }
  return <g style={{ pointerEvents: "none" }}>{lines}</g>;
}
