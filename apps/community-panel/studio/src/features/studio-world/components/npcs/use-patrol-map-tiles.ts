"use client";

import { useEffect, useRef, useState } from "react";
import type { MapTile } from "@apeyron-engineering/shared-types";
import { useServerLink } from "@/api/server-runtime";
import { useServerMapViewport, type MapViewportParams } from "@/features/studio-world/api/get-server-map-viewport";
import { useReadyMapViewport } from "@/features/studio-world/components/world-map/use-ready-map-viewport";

const EMPTY_TILES: MapTile[] = [];

export function usePatrolMapTiles(
  serverId: string,
  worldKey: string,
  vb: { x: number; z: number; w: number; h: number },
  size: { w: number; h: number },
) {
  const [mapViewportClientId] = useState(() => crypto.randomUUID());
  const link = useServerLink(serverId, { refetchInterval: 2_000 });
  const viewportGenerationRef = useRef(0);
  const [viewportRequest, setViewportRequest] = useState<MapViewportParams | null>(null);
  useEffect(() => {
    if (link.data?.status !== "online" || link.data.supportsMapViewport !== true || !link.data.liveConnectionToken) {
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
  }, [
    link.data?.liveConnectionToken,
    link.data?.status,
    link.data?.supportsMapViewport,
    mapViewportClientId,
    size.h,
    size.w,
    vb,
  ]);

  const mapQuery = useServerMapViewport(serverId, worldKey, link.data?.liveConnectionToken ?? null, viewportRequest);
  const readyViewport = useReadyMapViewport(
    serverId,
    worldKey,
    link.data?.status === "online" && link.data.supportsMapViewport === true
      ? (link.data.liveConnectionToken ?? null)
      : null,
    mapQuery.data,
  );

  return {
    manifest: readyViewport?.manifest ?? null,
    mapTiles: readyViewport?.tiles ?? EMPTY_TILES,
  };
}
