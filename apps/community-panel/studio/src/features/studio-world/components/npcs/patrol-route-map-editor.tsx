"use client";

import { mapGridStep } from "@/features/studio-world/domain/map-grid-step";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isPointInRegionPolygon } from "@apeyron-engineering/shared-types";
import {
  type PatrolPoint,
  type PatrolRoute,
  zoomMapViewportAtPoint,
  type WorldMap,
} from "@/features/authoring-kernel/public";
import { acceptsPatrolPoint, visiblePatrolTiles } from "./patrol-route-terrain";
import { PatrolRouteMapLayers } from "./patrol-route-map-layers";
import {
  isAnchorMarker,
  movePatrolPoint,
  patrolRouteWithDefaults,
  removePatrolPoint,
  reorderPatrolPoint,
  withPatrolPoint,
} from "./patrol-route-model";
import { PatrolRoutePanel } from "./patrol-route-panel";
import { usePatrolMapTiles } from "./use-patrol-map-tiles";

export function PatrolRouteMapEditor({
  serverId,
  map,
  worldKey,
  anchor,
  patrol,
  allowedPolygon = null,
  onChange,
  onClose,
}: Readonly<{
  serverId: string;
  map: WorldMap | null;
  worldKey: string;
  anchor: { x: number; z: number; label: string };
  patrol: PatrolRoute | null;
  allowedPolygon?: Array<{ x: number; z: number }> | null;
  onChange: (next: PatrolRoute | null) => void;
  onClose: () => void;
}>) {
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
  const [selectedIndex, setSelectedIndex] = useState<number | null>((patrol?.points.length ?? 0) > 0 ? 0 : null);
  const [draggingListPoint, setDraggingListPoint] = useState<number | null>(null);
  const route = patrolRouteWithDefaults(patrol);
  const t = useTranslations("NpcPatrolEditor");

  const aspect = size.h / size.w;
  const vb = useMemo(() => {
    const w = view.span;
    const h = view.span * aspect;
    return { x: view.cx - w / 2, z: view.cz - h / 2, w, h };
  }, [view, aspect]);
  const worldPerPx = view.span / size.w;
  const gridStep = mapGridStep(view.span / 12);

  const { manifest, mapTiles } = usePatrolMapTiles(serverId, worldKey, vb, size);

  const visibleTiles = useMemo(() => visiblePatrolTiles(mapTiles, vb), [mapTiles, vb]);
  const acceptsPoint = useCallback(
    (point: PatrolPoint) =>
      acceptsPatrolPoint(mapTiles, point) && (!allowedPolygon || isPointInRegionPolygon(point, allowedPolygon)),
    [allowedPolygon, mapTiles],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ w: Math.max(1, rect.width), h: Math.max(1, rect.height) });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if ((event.key === "Backspace" || event.key === "Delete") && selectedIndex !== null) {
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
      if (!svg) return { x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) };
      const point = svg.createSVGPoint();
      point.x = clientX;
      point.y = clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm) return { x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) };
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
    setSelectedIndex(next.points.length ? Math.min(index, next.points.length - 1) : null);
  }

  function deleteSelectedPoint() {
    if (selectedIndex !== null) deletePoint(selectedIndex);
  }

  const onPointerDown = useCallback((event: React.PointerEvent<SVGSVGElement>) => {
    (event.target as Element).setPointerCapture?.(event.pointerId);
    dragRef.current = {
      mode: "canvas",
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
  }, []);

  const onPointDown = useCallback((event: React.PointerEvent<SVGGElement>, index: number) => {
    event.stopPropagation();
    (event.target as Element).setPointerCapture?.(event.pointerId);
    dragRef.current = { mode: "point", index };
    setSelectedIndex(index);
  }, []);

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
      if (acceptsPoint(point)) onChange(movePatrolPoint(route, drag.index, point));
    },
    [acceptsPoint, onChange, route, toWorld, worldPerPx],
  );

  const endDrag = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (drag?.mode === "canvas" && !drag.moved) addPoint(toWorld(event.clientX, event.clientY));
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

  const addAnchorPoint = () => addPoint({ x: Math.round(anchor.x), y: null, z: Math.round(anchor.z) });

  const onListDrop = (event: React.DragEvent<HTMLButtonElement>, targetIndex: number) => {
    event.preventDefault();
    if (draggingListPoint === null) return;
    const next = reorderPatrolPoint(route, draggingListPoint, targetIndex);
    onChange(next);
    setSelectedIndex(targetIndex);
    setDraggingListPoint(null);
  };

  const authoredMarkers = map?.markers ?? [];
  const anchorMarker = authoredMarkers.find((marker) => isAnchorMarker(marker, anchor)) ?? null;
  const backgroundMarkers = authoredMarkers.filter((marker) => !isAnchorMarker(marker, anchor));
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
        <PatrolRouteMapLayers
          serverId={serverId}
          vb={vb}
          gridStep={gridStep}
          worldPerPx={worldPerPx}
          imageFormat={manifest?.imageFormat ?? null}
          visibleTiles={visibleTiles}
          zones={zones}
          backgroundMarkers={backgroundMarkers}
          anchorMarker={anchorMarker}
          anchor={anchor}
          route={route}
          selectedIndex={selectedIndex}
          onPointDown={onPointDown}
        />
      </svg>

      <PatrolRoutePanel
        pointCount={route.points.length}
        selectedIndex={selectedIndex}
        onSelectIndex={setSelectedIndex}
        onDragStartPoint={setDraggingListPoint}
        onListDrop={onListDrop}
        onUseNpcPosition={addAnchorPoint}
        onDeleteSelected={deleteSelectedPoint}
        onClose={onClose}
      />
    </div>
  );
}
