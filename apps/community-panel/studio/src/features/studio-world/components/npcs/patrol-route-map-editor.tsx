"use client";

import { mapGridStep } from "@/features/studio-world/domain/map-grid-step";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GripVertical, MapPinned, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isPointInRegionPolygon, type MapTile } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { useServerMapViewport, type MapViewportParams } from "@/features/studio-world/api/get-server-map-viewport";
import { useReadyMapViewport } from "@/features/studio-world/components/world-map/use-ready-map-viewport";
import { useServerLink } from "@/api/server-runtime";
import { cn } from "@/components/ui/utils";
import {
  DEFAULT_PATROL_ROUTE,
  type PatrolPoint,
  type PatrolRoute,
  readNpcPoint,
  NpcHeadImage,
  type NpcHeadImageValue,
  useNpcHead,
  zoomMapViewportAtPoint,
  type MapMarker,
  type WorldMap,
} from "@/features/authoring-kernel/public";
import {
  acceptsPatrolPoint,
  visiblePatrolTiles,
} from "./patrol-route-terrain";

const EMPTY_TILES: MapTile[] = [];

function patrolRouteWithDefaults(route: PatrolRoute | null): PatrolRoute {
  return route ?? DEFAULT_PATROL_ROUTE;
}

function withPatrolPoint(
  route: PatrolRoute | null,
  point: PatrolPoint,
): PatrolRoute {
  const current = patrolRouteWithDefaults(route);
  return { ...current, enabled: true, points: [...current.points, point] };
}

function movePatrolPoint(
  route: PatrolRoute,
  index: number,
  point: PatrolPoint,
): PatrolRoute {
  return {
    ...route,
    points: route.points.map((candidate, candidateIndex) =>
      candidateIndex === index ? point : candidate,
    ),
  };
}

function removePatrolPoint(route: PatrolRoute, index: number): PatrolRoute {
  const points = route.points.filter(
    (_, candidateIndex) => candidateIndex !== index,
  );
  return { ...route, points, enabled: route.enabled && points.length >= 2 };
}

function reorderPatrolPoint(
  route: PatrolRoute,
  from: number,
  to: number,
): PatrolRoute {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= route.points.length ||
    to >= route.points.length
  )
    return route;
  const points = [...route.points];
  const [item] = points.splice(from, 1);
  if (!item) return route;
  points.splice(to, 0, item);
  return { ...route, points };
}

function isAnchorMarker(
  marker: MapMarker,
  anchor: { x: number; z: number; label: string },
) {
  return (
    marker.kind === "npc" &&
    Math.round(marker.x) === Math.round(anchor.x) &&
    Math.round(marker.z) === Math.round(anchor.z) &&
    marker.label === anchor.label
  );
}

export function PatrolRouteMapEditor({
  serverId,
  map,
  worldKey,
  anchor,
  patrol,
  allowedPolygon = null,
  onChange,
  onClose,
}: {
  serverId: string;
  map: WorldMap | null;
  worldKey: string;
  anchor: { x: number; z: number; label: string };
  patrol: PatrolRoute | null;
  allowedPolygon?: Array<{ x: number; z: number }> | null;
  onChange: (next: PatrolRoute | null) => void;
  onClose: () => void;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<
    | {
        mode: "canvas";
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        moved: boolean;
      }
    | { mode: "point"; index: number }
    | null
  >(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState({ cx: anchor.x, cz: anchor.z, span: 180 });
  const [selectedIndex, setSelectedIndex] = useState<number | null>(
    (patrol?.points.length ?? 0) > 0 ? 0 : null,
  );
  const [draggingListPoint, setDraggingListPoint] = useState<number | null>(
    null,
  );
  const [mapViewportClientId] = useState(() => crypto.randomUUID());
  const route = patrolRouteWithDefaults(patrol);
  const t = useTranslations("NpcPatrolEditor");

  const link = useServerLink(serverId, { refetchInterval: 2_000 });
  const aspect = size.h / size.w;
  const vb = useMemo(() => {
    const w = view.span;
    const h = view.span * aspect;
    return { x: view.cx - w / 2, z: view.cz - h / 2, w, h };
  }, [view, aspect]);
  const worldPerPx = view.span / size.w;
  const gridStep = mapGridStep(view.span / 12);
  const markerR = 13 * worldPerPx;
  const pointR = 11 * worldPerPx;

  const viewportGenerationRef = useRef(0);
  const [viewportRequest, setViewportRequest] = useState<MapViewportParams | null>(null);
  useEffect(() => {
    if (
      link.data?.status !== "online" ||
      link.data.supportsMapViewport !== true ||
      !link.data.liveConnectionToken
    ) {
      setViewportRequest(null);
      return;
    }
    const timer = window.setTimeout(() => {
      viewportGenerationRef.current += 1;
      setViewportRequest({
        clientId: mapViewportClientId,
        requestId: crypto.randomUUID(),
        generation: viewportGenerationRef.current,
        minX: vb.x,
        minZ: vb.z,
        maxX: vb.x + vb.w,
        maxZ: vb.z + vb.h,
        viewportWidthPx: Math.round(size.w),
        viewportHeightPx: Math.round(size.h),
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [link.data?.liveConnectionToken, link.data?.status, link.data?.supportsMapViewport, mapViewportClientId, size.h, size.w, vb]);

  const mapQuery = useServerMapViewport(
    serverId,
    worldKey,
    link.data?.liveConnectionToken ?? null,
    viewportRequest,
  );
  const readyViewport = useReadyMapViewport(
    serverId,
    worldKey,
    link.data?.status === "online" && link.data.supportsMapViewport === true
      ? link.data.liveConnectionToken ?? null
      : null,
    mapQuery.data,
  );

  const manifest = readyViewport?.manifest ?? null;
  const mapTiles = readyViewport?.tiles ?? EMPTY_TILES;

  const visibleTiles = useMemo(
    () => visiblePatrolTiles(mapTiles, vb),
    [mapTiles, vb],
  );
  const acceptsPoint = useCallback(
    (point: PatrolPoint) => acceptsPatrolPoint(mapTiles, point)
      && (!allowedPolygon || isPointInRegionPolygon(point, allowedPolygon)),
    [allowedPolygon, mapTiles],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect)
        setSize({ w: Math.max(1, rect.width), h: Math.max(1, rect.height) });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (
        (event.key === "Backspace" || event.key === "Delete") &&
        selectedIndex != null
      ) {
        const target = event.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
        event.preventDefault();
        deletePoint(selectedIndex);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toWorld = useCallback(
    (clientX: number, clientY: number): PatrolPoint => {
      const svg = svgRef.current;
      if (!svg)
        return { x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) };
      const point = svg.createSVGPoint();
      point.x = clientX;
      point.y = clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm)
        return { x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) };
      const world = point.matrixTransform(ctm.inverse());
      return { x: Math.round(world.x), y: null, z: Math.round(world.y) };
    },
    [anchor.x, anchor.z],
  );

  const addPoint = useCallback(
    (point: PatrolPoint) => {
      if (!acceptsPoint(point)) {
        toast.info(allowedPolygon ? t("pickInsideRegion") : t("pickVisible"));
        return;
      }
      const next = withPatrolPoint(route, point);
      onChange(next);
      setSelectedIndex(next.points.length - 1);
    },
    [acceptsPoint, allowedPolygon, onChange, route, t],
  );

  function deletePoint(index: number) {
    const next = removePatrolPoint(route, index);
    onChange(next.points.length ? next : null);
    setSelectedIndex(
      next.points.length ? Math.min(index, next.points.length - 1) : null,
    );
  }

  const onPointerDown = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      (event.target as Element).setPointerCapture?.(event.pointerId);
      dragRef.current = {
        mode: "canvas",
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
    },
    [],
  );

  const onPointDown = useCallback(
    (event: React.PointerEvent<SVGGElement>, index: number) => {
      event.stopPropagation();
      (event.target as Element).setPointerCapture?.(event.pointerId);
      dragRef.current = { mode: "point", index };
      setSelectedIndex(index);
    },
    [],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.mode === "canvas") {
        const totalDx = event.clientX - drag.startX;
        const totalDy = event.clientY - drag.startY;
        if (!drag.moved && Math.hypot(totalDx, totalDy) < 4) return;
        drag.moved = true;
        const dx = (event.clientX - drag.lastX) * worldPerPx;
        const dz = (event.clientY - drag.lastY) * worldPerPx;
        drag.lastX = event.clientX;
        drag.lastY = event.clientY;
        setView((current) => ({
          ...current,
          cx: current.cx - dx,
          cz: current.cz - dz,
        }));
        return;
      }
      const point = toWorld(event.clientX, event.clientY);
      if (acceptsPoint(point))
        onChange(movePatrolPoint(route, drag.index, point));
    },
    [acceptsPoint, onChange, route, toWorld, worldPerPx],
  );

  const endDrag = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (drag?.mode === "canvas" && !drag.moved)
        addPoint(toWorld(event.clientX, event.clientY));
      dragRef.current = null;
    },
    [addPoint, toWorld],
  );

  const cancelDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  const onWheel = useCallback(
    (event: React.WheelEvent<SVGSVGElement>) => {
      const point = toWorld(event.clientX, event.clientY);
      const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
      setView((current) => zoomMapViewportAtPoint(current, point, factor));
    },
    [toWorld],
  );

  const useNpcPosition = () =>
    addPoint({ x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) });

  const onListDrop = (
    event: React.DragEvent<HTMLButtonElement>,
    targetIndex: number,
  ) => {
    event.preventDefault();
    if (draggingListPoint == null) return;
    const next = reorderPatrolPoint(route, draggingListPoint, targetIndex);
    onChange(next);
    setSelectedIndex(targetIndex);
    setDraggingListPoint(null);
  };

  const orderedLine = route.points
    .map((point) => `${point.x},${point.z}`)
    .join(" ");
  const authoredMarkers = map?.markers ?? [];
  const anchorMarker =
    authoredMarkers.find((marker) => isAnchorMarker(marker, anchor)) ?? null;
  const backgroundMarkers = authoredMarkers.filter(
    (marker) => !isAnchorMarker(marker, anchor),
  );
  const zones = map?.zones ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-background">
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.z} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="size-full touch-none"
        style={{ cursor: "crosshair" }}
        role="application"
        aria-label={t("mapAria")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={cancelDrag}
        onWheel={onWheel}
      >
        {manifest
          ? visibleTiles.map((tile) => (
              <TerrainTile
                key={`${tile.level}/${tile.tx}/${tile.ty}/${tile.rev}`}
                tile={tile}
                imageFormat={manifest.imageFormat}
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
              <circle
                cx={marker.x}
                cy={marker.z}
                r={markerR * 0.72}
                fill="var(--muted-foreground)"
                opacity={0.42}
              />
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
          <circle
            cx={anchor.x}
            cy={anchor.z}
            r={markerR * 2.05}
            fill="var(--primary)"
            opacity={0.15}
          />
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
          <g
            key={index}
            className="cursor-grab"
            onPointerDown={(event) => onPointDown(event, index)}
          >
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
      </svg>

      <div className="absolute top-4 right-4 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-overlay/95 p-3 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <MapPinned className="size-4 text-primary" />
              {t("title")}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {t("hint")}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("close")}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="mt-3 space-y-1.5">
          {route.points.length === 0 ? (
            <p className="text-muted-foreground rounded-xs bg-surface-raised p-3 text-xs">
              {t("addPoints")}
            </p>
          ) : (
            route.points.map((_, index) => (
              <button
                key={index}
                type="button"
                draggable
                onDragStart={() => setDraggingListPoint(index)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => onListDrop(event, index)}
                onClick={() => setSelectedIndex(index)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 rounded-full px-3 text-left text-xs transition-colors",
                  selectedIndex === index
                    ? "bg-primary/15 text-primary"
                    : "bg-surface-raised text-foreground",
                )}
              >
                <GripVertical
                  className="text-muted-foreground size-3.5 shrink-0"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">
                  {t("point", { number: index + 1 })}
                </span>
              </button>
            ))
          )}
        </div>

        {route.points.length < 2 ? (
          <p className="text-muted-foreground mt-2 text-xs">
            {t("addPoints")}
          </p>
        ) : null}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={useNpcPosition}
          >
            {t("useNpcPosition")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={selectedIndex == null}
            onClick={() => {
              if (selectedIndex != null) deletePoint(selectedIndex);
            }}
          >
            <Trash2 className="mr-1.5 size-3.5" />
            {t("deletePoint")}
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          className="mt-2 w-full"
          onClick={onClose}
        >
          {t("done")}
        </Button>
      </div>
    </div>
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
}: {
  serverId: string;
  marker: MapMarker | null;
  cx: number;
  cz: number;
  r: number;
  strokeW: number;
  muted?: boolean;
}) {
  const head = useNpcHead(
    serverId,
    marker ? readNpcPoint(marker.npc) : null,
  );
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
      <HeadFace
        image={head}
        cx={cx}
        cz={cz}
        size={size}
        strokeW={strokeW}
      />
    </g>
  );
}

function HeadFace({
  image,
  cx,
  cz,
  size,
  strokeW,
}: {
  image: NpcHeadImageValue;
  cx: number;
  cz: number;
  size: number;
  strokeW: number;
}) {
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

function TerrainTile({
  tile,
  imageFormat,
}: {
  tile: MapTile;
  imageFormat: string;
}) {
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

function Grid({
  vb,
  step,
}: {
  vb: { x: number; z: number; w: number; h: number };
  step: number;
}) {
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
