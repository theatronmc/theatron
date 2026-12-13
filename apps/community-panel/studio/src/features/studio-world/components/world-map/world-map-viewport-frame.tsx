"use client";

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  MapTile,
  MapViewportView,
  ServerLinkStatus,
} from "@apeyron-engineering/shared-types";
import { useServerMapViewport, type MapViewportParams } from "@/features/studio-world/api/get-server-map-viewport";
import { useReadyMapViewport } from "./use-ready-map-viewport";
import { WorldMapRenderBoundary } from "./world-map-render-boundary";
import {
  useWorldMapViewportActions,
  useWorldMapViewportState,
} from "./world-map-viewport-controller";

const EMPTY_TILES: MapTile[] = [];

export type WorldMapViewportFrameState = {
  view: { cx: number; cz: number; span: number };
  size: { w: number; h: number };
  vb: { x: number; z: number; w: number; h: number };
  worldPerPx: number;
  markerR: number;
  manifest: NonNullable<MapViewportView["manifest"]> | null;
  tiles: MapTile[];
  mapStatus: MapViewportView["status"] | null;
};

export const WorldMapViewportFrame = memo(function WorldMapViewportFrame({
  serverId,
  selectedWorldKey,
  connectionStatus,
  supportsMapViewport,
  liveConnectionToken,
  worldFramed,
  children,
}: {
  serverId: string;
  selectedWorldKey: string | null;
  connectionStatus: ServerLinkStatus | undefined;
  supportsMapViewport: boolean | undefined;
  liveConnectionToken: string | null | undefined;
  worldFramed: boolean;
  children: (state: WorldMapViewportFrameState) => ReactNode;
}) {
  const viewport = useWorldMapViewportActions();
  const view = useWorldMapViewportState((state) => state.view);
  const size = useWorldMapViewportState((state) => state.size);
  const [clientId] = useState(() => crypto.randomUUID());
  const generationRef = useRef(0);
  const pendingSettledRequestRef = useRef<Omit<MapViewportParams, "clientId" | "requestId" | "generation"> | null>(null);
  const [viewportRequest, setViewportRequest] = useState<MapViewportParams | null>(null);

  useEffect(
    () =>
      viewport.subscribeSettledView(() => {
        const request = pendingSettledRequestRef.current;
        if (!request) {
          setViewportRequest(null);
          return;
        }
        generationRef.current += 1;
        setViewportRequest({
          ...request,
          clientId,
          requestId: crypto.randomUUID(),
          generation: generationRef.current,
        });
      }),
    [clientId, viewport],
  );

  useEffect(() => {
    const element = viewport.svgRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        viewport.setSize({
          w: Math.max(1, rect.width),
          h: Math.max(1, rect.height),
        });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewport]);

  const aspect = size.h / size.w;
  const vb = useMemo(() => {
    const width = view.span;
    const height = view.span * aspect;
    return {
      x: view.cx - width / 2,
      z: view.cz - height / 2,
      w: width,
      h: height,
    };
  }, [aspect, view]);

  useEffect(() => {
    if (
      !selectedWorldKey ||
      !worldFramed ||
      connectionStatus !== "online" ||
      supportsMapViewport !== true ||
      !liveConnectionToken
    ) {
      pendingSettledRequestRef.current = null;
      setViewportRequest(null);
      return;
    }
    pendingSettledRequestRef.current = {
      minX: vb.x,
      minZ: vb.z,
      maxX: vb.x + vb.w,
      maxZ: vb.z + vb.h,
      viewportWidthPx: Math.round(size.w),
      viewportHeightPx: Math.round(size.h),
    };
    const timer = window.setTimeout(() => {
      viewport.notifySettledView();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [
    connectionStatus,
    liveConnectionToken,
    selectedWorldKey,
    size.h,
    size.w,
    supportsMapViewport,
    vb,
    viewport,
    worldFramed,
  ]);

  const mapQuery = useServerMapViewport(
    serverId,
    selectedWorldKey ?? undefined,
    liveConnectionToken ?? null,
    viewportRequest,
  );
  const readyViewport = useReadyMapViewport(
    serverId,
    selectedWorldKey || null,
    connectionStatus === "online" && supportsMapViewport === true
      ? liveConnectionToken ?? null
      : null,
    mapQuery.data,
  );
  const manifest = readyViewport?.manifest ?? null;
  const mapTiles = readyViewport?.tiles ?? EMPTY_TILES;
  const worldPerPx = view.span / size.w;
  return (
    <WorldMapRenderBoundary name="viewport">
      {children({
        view,
        size,
        vb,
        worldPerPx,
        markerR: 13 * worldPerPx,
        manifest,
        tiles: mapTiles,
        mapStatus: mapQuery.data?.status ?? null,
      })}
    </WorldMapRenderBoundary>
  );
});
