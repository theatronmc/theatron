"use client";

import { useEffect, useRef, useState, type PointerEventHandler } from "react";
import { useTranslations } from "next-intl";
import * as skinview3d from "skinview3d";
import type { NpcOrientation } from "@apeyron-engineering/shared-types";
import { DEFAULT_STEVE_SKIN_URL } from "./npc-skin-assets";
import { updatePlayerStage } from "./npc-scale-model";
import { withCorsCacheRepair } from "@/lib/cors-cache-repair";
import type { SkinAnimation, SkinDisplay } from "./skin-display";

const MOJANG_NAME = /^\w{1,16}$/;

function skinUrl(name: string): string {
  const user = MOJANG_NAME.test(name.trim()) ? name.trim() : "MHF_Steve";
  return `https://mc-heads.net/skin/${encodeURIComponent(user)}`;
}

function capeUrl(name: string): string {
  const user = MOJANG_NAME.test(name.trim()) ? name.trim() : "MHF_Steve";
  return `https://mc-heads.net/cape/${encodeURIComponent(user)}`;
}

function applyNpcOrientation(viewer: skinview3d.SkinViewer, orientation: NpcOrientation): void {
  viewer.playerObject.rotation.y = (orientation.yaw * Math.PI) / 180;
  viewer.playerObject.skin.head.rotation.y = 0;
  viewer.playerObject.skin.head.rotation.x = (orientation.pitch * Math.PI) / 180;
}

function animationFor(kind: SkinAnimation): skinview3d.PlayerAnimation | null {
  switch (kind) {
    case "walk":
      return new skinview3d.WalkingAnimation();
    case "run":
      return new skinview3d.RunningAnimation();
    case "fly":
      return new skinview3d.FlyingAnimation();
    case "none":
      return null;
    case "idle":
    default:
      return new skinview3d.IdleAnimation();
  }
}

export type StageStatus = "loading" | "ready" | "fallback" | "failed" | "unsupported";

const STATUS_MESSAGE_KEY = {
  loading: "loading",
  unsupported: "noWebgl",
  fallback: "fallback",
  failed: "unreachable",
} as const satisfies Record<Exclude<StageStatus, "ready">, string>;

export function SkinStage({
  skin,
  skinUrlOverride,
  display,
  scale = 1,
  initialZoom = 0.62,
  orientation,
  orientationControl = false,
  fallbackSkinUrl,
  onStatusChange,
  onCapeAvailable,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: Readonly<{
  skin: string;
  skinUrlOverride?: string;
  display: SkinDisplay;
  scale?: number;
  initialZoom?: number;
  orientation?: NpcOrientation;
  orientationControl?: boolean;
  fallbackSkinUrl?: string;
  onStatusChange?: (status: StageStatus) => void;
  onCapeAvailable?: (available: boolean) => void;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onPointerUp?: PointerEventHandler<HTMLDivElement>;
  onPointerCancel?: PointerEventHandler<HTMLDivElement>;
}>) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<skinview3d.SkinViewer | null>(null);
  const scaleRef = useRef(scale);
  const initialZoomRef = useRef(initialZoom);
  const orientationRef = useRef(orientation);
  const t = useTranslations("NpcSkinStage");
  const [status, setStatus] = useState<StageStatus>("loading");

  const statusCb = useRef(onStatusChange);
  const capeCb = useRef(onCapeAvailable);
  statusCb.current = onStatusChange;
  capeCb.current = onCapeAvailable;
  scaleRef.current = scale;
  initialZoomRef.current = initialZoom;
  orientationRef.current = orientation;

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    // The constructor throws in browsers that refuse a WebGL context (blocklisted GPU, WebGL off).
    let viewer: skinview3d.SkinViewer;
    try {
      viewer = new skinview3d.SkinViewer({
        canvas,
        width: Math.max(1, host.clientWidth),
        height: Math.max(1, host.clientHeight),
      });
    } catch {
      setStatus("unsupported");
      statusCb.current?.("unsupported");
      return;
    }
    viewer.background = null;
    viewer.controls.enableZoom = true;
    viewer.controls.enablePan = false;
    viewer.zoom = initialZoom;
    viewerRef.current = viewer;

    const ro = new ResizeObserver(() => {
      if (viewer.disposed) return;
      viewer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      viewer.dispose();
      viewerRef.current = null;
    };
  }, [initialZoom]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    let cancelled = false;

    setStatus("loading");
    statusCb.current?.("loading");

    const primaryUrl = skinUrlOverride ?? skinUrl(skin);
    const fallbackUrl = orientationControl ? (fallbackSkinUrl ?? DEFAULT_STEVE_SKIN_URL) : undefined;
    const requestedSteve = !skinUrlOverride && !MOJANG_NAME.test(skin.trim());
    const load = (url: string) => withCorsCacheRepair(url, () => viewer.loadSkin(url, { ears: "load-only" }));

    load(primaryUrl)
      .then(() => {
        if (cancelled || viewer.disposed) return;
        updatePlayerStage(viewer, scaleRef.current, initialZoomRef.current);
        if (orientationRef.current) applyNpcOrientation(viewer, orientationRef.current);
        const nextStatus: StageStatus = orientationControl && requestedSteve ? "fallback" : "ready";
        setStatus(nextStatus);
        statusCb.current?.(nextStatus);
      })
      .catch(() => {
        if (cancelled || viewer.disposed) return;
        if (fallbackUrl && fallbackUrl !== primaryUrl) {
          load(fallbackUrl)
            .then(() => {
              if (cancelled || viewer.disposed) return;
              updatePlayerStage(viewer, scaleRef.current, initialZoomRef.current);
              if (orientationRef.current) applyNpcOrientation(viewer, orientationRef.current);
              setStatus("fallback");
              statusCb.current?.("fallback");
            })
            .catch(() => {
              if (cancelled || viewer.disposed) return;
              setStatus("failed");
              statusCb.current?.("failed");
            });
          return;
        }
        setStatus("failed");
        statusCb.current?.("failed");
      });

    if (skinUrlOverride) {
      viewer.resetCape();
      capeCb.current?.(false);
      return () => {
        cancelled = true;
      };
    }

    viewer
      .loadCape(capeUrl(skin))
      .then(() => {
        if (cancelled || viewer.disposed) return;
        capeCb.current?.(true);
      })
      .catch(() => {
        if (cancelled || viewer.disposed) return;
        viewer.resetCape();
        capeCb.current?.(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fallbackSkinUrl, orientationControl, skin, skinUrlOverride]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.playerObject.skin.setOuterLayerVisible(display.outerLayer);
    viewer.playerObject.backEquipment = display.back === "none" ? null : display.back;
    viewer.playerObject.ears.visible = display.ears;
    viewer.autoRotate = orientationControl ? false : display.rotate;
    viewer.autoRotateSpeed = 0.6;
  }, [display.outerLayer, display.back, display.ears, display.rotate, orientationControl]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (orientationControl) {
      viewer.animation = null;
      if (orientationRef.current) applyNpcOrientation(viewer, orientationRef.current);
      return;
    }
    viewer.animation = animationFor(display.animation);
    if (viewer.animation) viewer.animation.speed = display.animation === "idle" ? 0.6 : 1;
  }, [display.animation, orientationControl]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.controls.enableRotate = !orientationControl;
    viewer.autoRotate = orientationControl ? false : display.rotate;
    if (orientationControl && orientation) {
      viewer.animation = null;
      applyNpcOrientation(viewer, orientation);
    }
  }, [display.rotate, orientation, orientationControl]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    updatePlayerStage(viewer, scale, initialZoom);
  }, [initialZoom, scale]);

  return (
    <div
      ref={hostRef}
      className="relative min-h-0 w-full flex-1"
      style={orientationControl ? { touchAction: "none" } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <canvas ref={canvasRef} className="block size-full" />
      {status !== "ready" ? (
        <div className="pointer-events-none absolute inset-0 flex items-end justify-center px-4 pb-6">
          <p className="text-muted-foreground text-center text-[11px]">{t(STATUS_MESSAGE_KEY[status])}</p>
        </div>
      ) : null}
    </div>
  );
}
