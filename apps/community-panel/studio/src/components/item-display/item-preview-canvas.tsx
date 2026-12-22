"use client";

import { RawImage } from "@/components/ui/raw-image";
import { useTranslations } from "next-intl";
import { useContext, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { normalizeItemModel } from "@apeyron-engineering/shared-types";
import { blockbenchJsonToThreeGroup } from "@/components/item-display/model-viewer.service";
import { cn } from "@/components/ui/utils";
import { PreviewContext } from "./item-preview-context";

function createPreviewRenderer() {
  return new THREE.WebGLRenderer({ alpha: true, antialias: true });
}

function loadTexture(url: string) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (loaded) => {
        loaded.colorSpace = THREE.SRGBColorSpace;
        resolve(loaded);
      },
      undefined,
      reject,
    );
  });
}

/**
 * The orthographic frustum that shows `halfHeight` above and below the centre at `zoom`, widened to the canvas' aspect; a
 * canvas narrower than tall zooms out so the model still fits its width.
 */
export function previewFrustum(halfHeight: number, width: number, height: number, zoom: number) {
  const aspect = width / height;
  const half = halfHeight / Math.min(zoom, aspect * zoom);
  return { top: half, bottom: -half, left: -half * aspect, right: half * aspect };
}

/** How much of the canvas' shorter side the posed model fills at zoom 1; the rest is padding. */
export const PREVIEW_FILL = 0.8;

/**
 * Centres a posed model on the view axis and returns the frame that fits it: the screen-space (x, y) extent of the
 * transformed geometry padded to `PREVIEW_FILL`, and a depth to place the camera beyond it.
 */
export function fitPosedModel(group: THREE.Object3D): { halfHeight: number; depth: number } {
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group, true);
  if (bounds.isEmpty()) return { halfHeight: 1, depth: 1 };
  group.position.sub(bounds.getCenter(new THREE.Vector3()));
  const size = bounds.getSize(new THREE.Vector3());
  return { halfHeight: Math.max(size.x, size.y, 1e-3) / 2 / PREVIEW_FILL, depth: Math.max(size.x, size.y, size.z, 1) };
}

export function ItemPreview({
  textureUrl,
  textureUrls,
  model,
  interactive = false,
  zoom = 1,
  onRendered,
  onRenderFailed,
  className,
}: Readonly<{
  textureUrl?: string | null;
  textureUrls?: Record<string, string>;
  model?: unknown;
  interactive?: boolean;
  zoom?: number;
  /** Receives the painted 2D canvas once. Used by compact thumbnail generation. */
  onRendered?: (canvas: HTMLCanvasElement) => void;
  /** Reports terminal texture/model/WebGL failures to queue-based callers. */
  onRenderFailed?: () => void;
  className?: string;
}>) {
  const t = useTranslations("ItemPreview");
  const draw = useContext(PreviewContext);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);
  const failedSource = textureUrl ?? Object.values(textureUrls ?? {})[0];
  useEffect(() => {
    const canvas = canvasRef.current;
    setRendered(false);
    setFailed(false);
    const resolvedUrls = textureUrls ?? (textureUrl ? { layer0: textureUrl } : {});
    if (!canvas || !Object.keys(resolvedUrls).length || !draw) return;
    let disposed = false;
    let visible = false;
    let loading = false;
    let group: THREE.Group | null = null;
    const textures: Record<string, THREE.Texture> = {};
    let controls: OrbitControls | null = null;
    let settled = false;
    const reportFailure = () => {
      setFailed(true);
      if (settled) return;
      settled = true;
      onRenderFailed?.();
    };
    const scene = new THREE.Scene();
    // Orthographic, as Minecraft draws inventory icons: a perspective camera converges the vertical edges of a model turned
    // by its GUI pose, and an item its translation moves off-centre reads as leaning.
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
    /** Half the visible height at zoom 1: the fitted model plus a margin, set once the model is in. */
    let halfHeight = 1;
    const normalized =
      model === null || model === undefined
        ? {
            parent: "minecraft:item/generated" as const,
            textures: { layer0: "theatron:preview" },
          }
        : normalizeItemModel(model, "theatron:preview");
    if (!normalized) {
      reportFailure();
      return;
    }
    const render = () => {
      if (disposed || !group || !visible) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      // The fit and the caller's zoom shape the frustum; `camera.zoom` stays the orbit controls' own.
      Object.assign(camera, previewFrustum(halfHeight, width, height, zoom));
      camera.updateProjectionMatrix();
      const ok = draw(createPreviewRenderer, scene, camera, canvas);
      setRendered(ok);
      if (!ok) reportFailure();
      if (ok && !settled) {
        settled = true;
        onRendered?.(canvas);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      if (visible && !loading) {
        loading = true;
        void load();
      }
      render();
    });
    observer.observe(canvas);
    const resize = new ResizeObserver(render);
    resize.observe(canvas);
    const load = () =>
      Promise.all(
        Object.entries(resolvedUrls).map(async ([slot, url]) => {
          textures[slot] = await loadTexture(url);
        }),
      )
        .then(() => {
          if (disposed) {
            Object.values(textures).forEach((value) => value.dispose());
            return;
          }
          try {
            const layer0 = textures.layer0;
            if (!normalized.elements && !layer0) throw new Error("Missing layer0 texture");
            group = blockbenchJsonToThreeGroup(
              layer0 && !normalized.elements ? spriteModel(layer0.image as HTMLImageElement) : normalized,
              textures,
            );
            // Display transforms rotate about Minecraft's [8,8,8] item origin.
            group.children.forEach((child) => {
              child.position.set(-8, -8, -8);
            });
            const display = normalized.display?.gui;
            if (display?.rotation)
              group.rotation.set(...(display.rotation.map(THREE.MathUtils.degToRad) as [number, number, number]));
            if (display?.scale) group.scale.set(...display.scale);
            if (display?.translation) group.position.set(...display.translation);
            scene.add(group);
            const front = normalized.gui_light === "front" || !normalized.elements;
            scene.add(new THREE.AmbientLight(0xffffff, front ? 2.5 : 1.5));
            const key = new THREE.DirectionalLight(0xffffff, front ? 0.5 : 2);
            key.position.set(front ? 0 : -15, front ? 0 : 25, 30);
            scene.add(key);
            // Fit what the GUI pose shows, not the raw geometry: a three-block sofa and a one-block barrel fill their
            // card alike, whatever their authored GUI scale.
            const fit = fitPosedModel(group);
            halfHeight = fit.halfHeight;
            camera.position.set(0, 0, fit.depth * 10);
            camera.far = fit.depth * 20;
            camera.lookAt(0, 0, 0);
            if (interactive) {
              controls = new OrbitControls(camera, canvas);
              controls.enablePan = false;
              controls.minZoom = 0.25;
              controls.maxZoom = 3.3;
              controls.addEventListener("change", render);
            }
            render();
          } catch {
            reportFailure();
          }
        })
        .catch(() => {
          if (!disposed) reportFailure();
        });
    return () => {
      disposed = true;
      observer.disconnect();
      resize.disconnect();
      controls?.dispose();
      group?.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
      Object.values(textures).forEach((texture) => texture.dispose());
    };
  }, [draw, textureUrl, textureUrls, model, interactive, zoom, onRendered, onRenderFailed]);
  return (
    <div
      className={cn("relative flex size-full items-center justify-center", className)}
      data-testid="item-preview"
      data-rendered={rendered}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t("aria")}
        className={cn(
          "size-full transition-opacity",
          !rendered && "opacity-0",
          interactive && "cursor-grab touch-none active:cursor-grabbing",
        )}
      />
      {!rendered && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
          {(textureUrl || textureUrls) && failed ? (
            <>
              {failedSource && (
                <RawImage
                  src={failedSource}
                  alt={t("texture")}
                  className="h-auto w-auto max-h-[70%] max-w-[70%] object-contain [image-rendering:pixelated]"
                />
              )}
              <span>{t("unavailable")}</span>
            </>
          ) : (
            <span>{textureUrl || textureUrls ? t("loading") : t("upload")}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Generated items have one-pixel thickness and rims only at opaque pixel boundaries. */
function spriteModel(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(image.width, 256);
  canvas.height = Math.min(image.height, 256);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const opaque = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && (data[(y * width + x) * 4 + 3] ?? 0) > 25;
  const elements: unknown[] = [
    {
      from: [0, 0, 7.5],
      to: [16, 16, 8.5],
      faces: {
        north: { texture: "#layer0", uv: [16, 0, 0, 16] },
        south: { texture: "#layer0", uv: [0, 0, 16, 16] },
      },
    },
  ];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!opaque(x, y)) continue;
      const faces: Record<string, unknown> = {};
      for (const [direction, dx, dy] of [
        ["west", -1, 0],
        ["east", 1, 0],
        ["up", 0, -1],
        ["down", 0, 1],
      ] as const) {
        if (!opaque(x + dx, y + dy))
          faces[direction] = {
            texture: "#layer0",
            uv: [
              ((x + 0.1) * 16) / width,
              ((y + 0.1) * 16) / height,
              ((x + 0.9) * 16) / width,
              ((y + 0.9) * 16) / height,
            ],
          };
      }
      if (Object.keys(faces).length)
        elements.push({
          from: [(x * 16) / width, 16 - ((y + 1) * 16) / height, 7.5],
          to: [((x + 1) * 16) / width, 16 - (y * 16) / height, 8.5],
          faces,
        });
    }
  return { textures: { layer0: "theatron:preview" }, elements };
}
