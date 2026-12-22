"use client";

import { useEffect, useRef, useState, type PointerEventHandler } from "react";
import { useTranslations } from "next-intl";
import * as skinview3d from "skinview3d";
import type { NpcOrientation } from "@apeyron-engineering/shared-types";
import { DEFAULT_STEVE_SKIN_URL } from "./npc-skin-assets";
import { updatePlayerStage } from "./npc-scale-model";
import { withCorsCacheRepair } from "@/lib/cors-cache-repair";
import type { SkinAnimation, SkinDisplay } from "./skin-display";

/**
 * THE CHARACTER STAGE — the inhabitant's real Minecraft body, in 3D, filling the middle of the
 * character sheet.
 *
 * ## Why `skinview3d` and not the `headview3d` already installed
 *
 * `headview3d` is a fork of this package that renders the HEAD ONLY — its `SkinObject` exposes a
 * `head` and nothing else, no `body`, no arms, no legs (check `node_modules/headview3d/libs/model.d.ts`
 * if this ever looks wrong). It is the right package for the small round avatar in `components/world`,
 * and it cannot draw the standing character this screen is built around. So the upstream project is
 * a second dependency rather than a replacement, and both stay.
 *
 * ## What the toggles actually do
 *
 * Every switch on the "Visual settings" panel drives a REAL property of the renderer — the
 * outer skin layer, the back equipment, the ears, the animation, the rotation. None of them is
 * decoration and none of them writes to the authored NPC: this is how the character is DISPLAYED
 * to you while you work on it, which is exactly what those toggles mean on a character sheet.
 *
 * ## The one thing that can fail
 *
 * The skin comes from a public service by Mojang name. A name nobody has ever used resolves to
 * Steve (that is the service's own behaviour, not ours); a service that cannot be reached at all
 * leaves the canvas empty; orientation previews can opt into a neutral Steve fallback while the
 * full character sheet still reports the failure to its existing status surface.
 */

/** Mojang names are 1–16 of `[A-Za-z0-9_]`. Anything else is not a name, so Steve stands in. */
const MOJANG_NAME = /^[A-Za-z0-9_]{1,16}$/;

function skinUrl(name: string): string {
  const user = MOJANG_NAME.test(name.trim()) ? name.trim() : "MHF_Steve";
  return `https://mc-heads.net/skin/${encodeURIComponent(user)}`;
}

function capeUrl(name: string): string {
  const user = MOJANG_NAME.test(name.trim()) ? name.trim() : "MHF_Steve";
  return `https://mc-heads.net/cape/${encodeURIComponent(user)}`;
}

/** Apply the authored direction to the stage's single Minecraft renderer. */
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

export type StageStatus =
  | "loading"
  | "ready"
  /** The requested skin failed, so the neutral Steve preview is being shown. */
  | "fallback"
  /** The skin texture could not be fetched — a bad name, or no network. */
  | "failed"
  /** This browser gave us no WebGL context. Nothing about the skin is wrong. */
  | "unsupported";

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
}: {
  /** A Mojang name. Empty or invalid renders Steve. */
  skin: string;
  /** Engine-owned preset source URL. When present, no username resolver is used. */
  skinUrlOverride?: string;
  display: SkinDisplay;
  /** Effective unsaved NPC scale. The stage remains the sole player renderer. */
  scale?: number;
  /** Initial camera distance. Smaller values show more space around the full body. */
  initialZoom?: number;
  /** Placement-owned direction shown by the optional drag-controlled preview. */
  orientation?: NpcOrientation;
  /** Disables camera rotation and auto-rotation while the orientation preview owns the pointer. */
  orientationControl?: boolean;
  /** Optional URL to use when the requested skin cannot be loaded. */
  fallbackSkinUrl?: string;
  onStatusChange?: (status: StageStatus) => void;
  /**
   * Whether this skin's owner actually HAS a cape. The toggle is disabled when they do not —
   * better than a switch that turns on and visibly does nothing.
   */
  onCapeAvailable?: (available: boolean) => void;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onPointerUp?: PointerEventHandler<HTMLDivElement>;
  onPointerCancel?: PointerEventHandler<HTMLDivElement>;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<skinview3d.SkinViewer | null>(null);
  const scaleRef = useRef(scale);
  const initialZoomRef = useRef(initialZoom);
  const orientationRef = useRef(orientation);
  const t = useTranslations("NpcSkinStage");
  const [status, setStatus] = useState<StageStatus>("loading");

  /*
   * The two callbacks live on refs, and that is not ceremony: a parent passing an inline arrow —
   * which every parent does — would otherwise change identity on each render, and if the skin
   * effect depended on them it would re-download the texture on every keystroke in the name field.
   */
  const statusCb = useRef(onStatusChange);
  const capeCb = useRef(onCapeAvailable);
  statusCb.current = onStatusChange;
  capeCb.current = onCapeAvailable;
  scaleRef.current = scale;
  initialZoomRef.current = initialZoom;
  orientationRef.current = orientation;

  /* ---- create the viewer once, and keep it sized to its box ---- */
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;

    /*
     * The constructor asks for a WebGL context, and there are real browsers that will not give
     * one — a blocklisted GPU, WebGL switched off, a headless run without a software renderer.
     * Unguarded, that throws during render and takes the whole character sheet down with it, so
     * the failure is caught and reported as a failed stage: you lose the 3D preview and keep
     * every panel that actually authors something.
     */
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
    // Transparent background: the stage's own gradient shows through, so the character stands in
    // the panel rather than inside a second, differently-coloured box.
    viewer.background = null;
    // The stage is now full-bleed (no surrounding page scroll to fight), so the wheel/pinch zooms
    // the character directly — the settings panel's zoom slider is retired in favour of it. Start
    // zoomed OUT so the whole character stands in the scene with headroom, not filling the frame.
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

  /* ---- the skin itself, reloaded when the name changes ---- */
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

    // The cape is a separate texture and MOST players do not have one, so a rejection here is the
    // normal case and not an error: it just means the back toggles have nothing to show.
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

  /* ---- the display toggles ---- */
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.playerObject.skin.setOuterLayerVisible(display.outerLayer);
    viewer.playerObject.backEquipment = display.back === "none" ? null : display.back;
    viewer.playerObject.ears.visible = display.ears;
    viewer.autoRotate = orientationControl ? false : display.rotate;
    viewer.autoRotateSpeed = 0.6;
    // `zoom` is NOT forced here any more — the wheel owns it now (see `enableZoom`). Setting it on
    // every display change would snap the camera back and fight the user's wheel/pinch.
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
          <p className="text-muted-foreground text-center text-[11px]">
            {status === "loading"
              ? t("loading")
              : status === "unsupported"
                ? t("noWebgl")
                : status === "fallback"
                  ? t("fallback")
                  : t("unreachable")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
