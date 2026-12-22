"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { GridLayer, TerrainLayer } from "@/features/studio-world/components/world-map/world-map-layers";
import {
  POINT_PICKER_SPAN,
  panPointPickerView,
  pickedBlock,
  pointPickerGridStep,
  pointPickerViewBox,
  zoomPointPickerView,
  type PointPickerView,
  type WorldBox,
  type PointPickerProps,
} from "@/features/authoring-kernel/public";
import { useServerMapViewport } from "@/features/studio-world/api/get-server-map-viewport";
import { useServerLink } from "@/api/server-runtime";

const TERRAIN_PX = 512;
const CLICK_SLOP_PX = 4;

function useWorldTerrain(serverId: string | undefined, world: string, box: WorldBox, px: number) {
  const link = useServerLink(serverId);
  const live =
    link.data?.status === "online" && link.data.supportsMapViewport === true
      ? (link.data.liveConnectionToken ?? null)
      : null;
  const [clientId] = useState(() => crypto.randomUUID());
  const request = useMemo(
    () =>
      live
        ? {
            clientId,
            requestId: crypto.randomUUID(),
            generation: 1,
            minX: box.x,
            minZ: box.z,
            maxX: box.x + box.w,
            maxZ: box.z + box.h,
            viewportWidthPx: px,
            viewportHeightPx: px,
          }
        : null,
    [clientId, live, box.x, box.z, box.w, box.h, px],
  );
  const map = useServerMapViewport(serverId, world, live, request);
  const [ready, setReady] = useState<NonNullable<typeof map.data> | null>(null);
  useEffect(() => {
    if (map.data?.status === "ready" && map.data.manifest?.worldKey === world) setReady(map.data);
  }, [map.data, world]);
  const current = ready?.manifest?.worldKey === world ? ready : null;
  return {
    live: live !== null,
    terrain: current?.manifest?.imageFormat
      ? { tiles: current.tiles ?? [], imageFormat: current.manifest.imageFormat }
      : null,
  };
}

function worldAt(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; z: number } | null {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  return { x: point.x, z: point.y };
}

/** Pick a block on a pannable map. Remount to change the initial center. */
export function WorldMapPointPicker({
  serverId,
  world,
  center,
  value,
  others = [],
  facing = null,
  label,
  onPick,
}: Readonly<PointPickerProps>) {
  const t = useTranslations("MapPointPicker");
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);
  const [view, setView] = useState<PointPickerView>(() => ({
    cx: center.x,
    cz: center.z,
    span: POINT_PICKER_SPAN.initial,
  }));
  const [settled, setSettled] = useState(view);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(view), 250);
    return () => clearTimeout(timer);
  }, [view]);
  const settledBox = useMemo(() => pointPickerViewBox(settled), [settled]);
  const { live, terrain } = useWorldTerrain(serverId, world, settledBox, TERRAIN_PX);
  const terrainStatus = live ? t("loading") : t("offline");
  const vb = pointPickerViewBox(view);
  const mark = view.span / 60;
  const facingEnd =
    value && facing !== null
      ? {
          x: value.x - Math.sin((facing * Math.PI) / 180) * mark * 5,
          z: value.z + Math.cos((facing * Math.PI) / 180) * mark * 5,
        }
      : null;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const around = worldAt(svg, event.clientX, event.clientY);
      if (around) setView((current) => zoomPointPickerView(current, around, Math.exp(event.deltaY * 0.0015)));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (factor: number) =>
    setView((current) => zoomPointPickerView(current, { x: current.cx, z: current.cz }, factor));

  return (
    <figure aria-label={label} className="bg-background/40 relative m-0 overflow-hidden rounded-2xl border">
      <svg
        ref={svgRef}
        role="application"
        aria-label={t("mapLabel")}
        tabIndex={0}
        viewBox={`${vb.x} ${vb.z} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="block aspect-square max-h-[42vh] w-full cursor-crosshair touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-primary"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          const matrix = event.currentTarget.getScreenCTM();
          if (!current || current.pointerId !== event.pointerId || !matrix) return;
          if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > CLICK_SLOP_PX)
            current.moved = true;
          if (current.moved) {
            const dx = (event.clientX - current.lastX) / matrix.a;
            const dz = (event.clientY - current.lastY) / matrix.d;
            setView((previous) => panPointPickerView(previous, dx, dz));
          }
          current.lastX = event.clientX;
          current.lastY = event.clientY;
        }}
        onPointerUp={(event) => {
          const current = drag.current;
          drag.current = null;
          if (!current || current.pointerId !== event.pointerId) return;
          event.currentTarget.releasePointerCapture(event.pointerId);
          if (current.moved) return;
          const point = worldAt(event.currentTarget, event.clientX, event.clientY);
          if (point) onPick(pickedBlock(point));
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          const step = view.span / 8;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [step, 0],
            ArrowRight: [-step, 0],
            ArrowUp: [0, step],
            ArrowDown: [0, -step],
          };
          const move = moves[event.key];
          if (move) {
            event.preventDefault();
            const [dx, dz] = move;
            setView((current) => panPointPickerView(current, dx, dz));
          } else if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            zoomBy(1 / 1.5);
          } else if (event.key === "-") {
            event.preventDefault();
            zoomBy(1.5);
          }
        }}
      >
        {terrain ? <TerrainLayer tiles={terrain.tiles} imageFormat={terrain.imageFormat} vb={vb} /> : null}
        <GridLayer vb={vb} step={pointPickerGridStep(view.span)} />
        {others.map((point, index) => (
          <circle
            key={`${point.x}:${point.z}:${index}`}
            cx={point.x}
            cy={point.z}
            r={mark * 0.7}
            fill="var(--muted-foreground)"
            fillOpacity={0.6}
            stroke="var(--background)"
            strokeWidth={mark * 0.25}
          />
        ))}
        {value ? (
          <g aria-hidden>
            <circle cx={value.x} cy={value.z} r={mark * 2.4} fill="var(--primary)" fillOpacity={0.18} />
            {facingEnd ? (
              <line
                x1={value.x}
                y1={value.z}
                x2={facingEnd.x}
                y2={facingEnd.z}
                stroke="var(--primary)"
                strokeWidth={mark * 0.45}
                strokeLinecap="round"
              />
            ) : null}
            <circle
              cx={value.x}
              cy={value.z}
              r={mark}
              fill="var(--primary)"
              stroke="var(--background)"
              strokeWidth={mark * 0.35}
            />
          </g>
        ) : null}
      </svg>
      <div className="absolute top-2 right-2 flex flex-col gap-1">
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label={t("zoomIn")}
          onClick={() => zoomBy(1 / 1.5)}
        >
          <Plus aria-hidden />
        </Button>
        <Button type="button" variant="secondary" size="icon-sm" aria-label={t("zoomOut")} onClick={() => zoomBy(1.5)}>
          <Minus aria-hidden />
        </Button>
      </div>
      <figcaption className="text-muted-foreground px-3 py-2 text-xs">
        {!terrain ? `${terrainStatus} ` : null}
        {t("help")}
      </figcaption>
    </figure>
  );
}
