"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import * as THREE from "minecraft-renderer/node_modules/three";
import { OrbitControls } from "minecraft-renderer/node_modules/three/examples/jsm/controls/OrbitControls.js";
import { EntityMesh } from "minecraft-renderer/src/three/entity/EntityMesh";
import entities from "minecraft-renderer/src/three/entity/entities.json";
import externalTextures from "minecraft-renderer/src/three/entity/externalTextures.json";
import type { NamespacedKey } from "@apeyron-engineering/shared-types";
import { npcEntityTextureOverrides } from "./npc-entity-textures";

export type EntityStageStatus = "loading" | "ready" | "failed" | "unsupported";

function entityName(modelKey: NamespacedKey): string {
  return modelKey.replace(/^minecraft:/, "");
}

export function npcEntityUsesBedrockGeometry(modelKey: NamespacedKey): boolean {
  return Object.hasOwn(entities as Record<string, unknown>, entityName(modelKey));
}

export function npcEntityTextureSource(modelKey: NamespacedKey): string | null {
  const source = (externalTextures as Partial<Record<string, string>>)[entityName(modelKey)];
  return source?.startsWith("data:image/") ? source : null;
}

function loadPreviewTexture(modelKey: NamespacedKey): THREE.Texture | null {
  const source = npcEntityTextureSource(modelKey);
  if (!source) return null;

  const texture = new THREE.TextureLoader().load(source);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.flipY = npcEntityUsesBedrockGeometry(modelKey) ? false : true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

type RenderableMaterial = {
  map?: unknown;
  color?: { set: (color: number | string) => void };
  transparent?: boolean;
  alphaTest?: number;
  needsUpdate?: boolean;
  dispose?: () => void;
};

type RenderableMesh = {
  isMesh?: boolean;
  geometry?: { dispose?: () => void };
  material?: RenderableMaterial | RenderableMaterial[];
};

function materialsFor(object: RenderableMesh): RenderableMaterial[] {
  if (!object.isMesh || !object.material) return [];
  return Array.isArray(object.material) ? object.material : [object.material];
}

export function applyPreviewTexture(root: { traverse: (visit: (object: unknown) => void) => void }, texture: unknown | null) {
  if (!texture) return;

  root.traverse(object => {
    for (const material of materialsFor(object as RenderableMesh)) {
      material.map = texture;
      material.color?.set(0xffffff);
      material.transparent = true;
      material.alphaTest = 0.1;
      material.needsUpdate = true;
    }
  });
}

export type EntityCameraFrame = {
  target: [number, number, number];
  position: [number, number, number];
  near: number;
  far: number;
};

export function entityCameraFrameForBounds({
  min,
  max,
  fovDegrees,
  aspect,
}: {
  min: [number, number, number];
  max: [number, number, number];
  fovDegrees: number;
  aspect: number;
}): EntityCameraFrame {
  const width = Math.max(max[0] - min[0], 0.001);
  const height = Math.max(max[1] - min[1], 0.001);
  const depth = Math.max(max[2] - min[2], 0.001);
  const center: [number, number, number] = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];
  const safeAspect = Math.max(aspect, 0.2);
  const fov = (fovDegrees * Math.PI) / 180;
  const verticalDistance = height / (2 * Math.tan(fov / 2));
  const horizontalDistance = width / (2 * Math.tan(fov / 2) * safeAspect);
  const distance = Math.max(verticalDistance, horizontalDistance, depth * 1.25, 1.6) * 1.22;
  const sideOffset = distance * 0.22;
  const lift = Math.max(height * 0.04, distance * 0.06);

  return {
    target: [center[0], center[1] + height * 0.03, center[2]],
    position: [center[0] + sideOffset, center[1] + lift, center[2] + distance],
    near: Math.max(0.01, distance / 100),
    far: Math.max(100, distance * 100),
  };
}

function frameEntity(camera: THREE.PerspectiveCamera, object: THREE.Object3D, controls: OrbitControls) {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const frame = entityCameraFrameForBounds({
    min: box.min.toArray() as [number, number, number],
    max: box.max.toArray() as [number, number, number],
    fovDegrees: camera.fov,
    aspect: camera.aspect,
  });

  controls.target.set(...frame.target);
  camera.near = frame.near;
  camera.far = frame.far;
  camera.position.set(...frame.position);
  camera.updateProjectionMatrix();
  controls.update();
}

export function NpcEntityStage({
  modelKey,
  rotate = true,
  onStatusChange,
}: {
  modelKey: NamespacedKey;
  rotate?: boolean;
  onStatusChange?: (status: EntityStageStatus) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const entityRef = useRef<THREE.Object3D | null>(null);
  const statusCb = useRef(onStatusChange);
  const t = useTranslations("NpcEntityStage");
  const [status, setStatus] = useState<EntityStageStatus>("loading");
  statusCb.current = onStatusChange;

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, canvas });
    } catch {
      setStatus("unsupported");
      statusCb.current?.("unsupported");
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000);
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x2b3140, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(3, 5, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9fffe7, 0.65);
    fill.position.set(-4, 2, -2);
    scene.add(fill);

    let disposed = false;
    let frame = 0;

    const setSize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    try {
      const entity = new EntityMesh("1.21.4", entityName(modelKey), undefined, {
        textures: npcEntityTextureOverrides(modelKey),
      });
      if (!entity.mesh) throw new Error(`No 3D entity mesh for ${modelKey}`);
      applyPreviewTexture(entity.mesh, loadPreviewTexture(modelKey));
      entity.mesh.rotation.y = Math.PI;
      entityRef.current = entity.mesh;
      scene.add(entity.mesh);
      setSize();
      frameEntity(camera, entity.mesh, controls);
      setStatus("ready");
      statusCb.current?.("ready");
    } catch (error) {
      console.error(error);
      setStatus("failed");
      statusCb.current?.("failed");
    }

    const ro = new ResizeObserver(() => {
      setSize();
      const entity = entityRef.current;
      if (entity) frameEntity(camera, entity, controls);
    });
    ro.observe(host);

    const tick = () => {
      if (disposed) return;
      const entity = entityRef.current;
      if (entity && rotate) entity.rotation.y += 0.006;
      controls.update();
      renderer.render(scene, camera);
      frame = window.requestAnimationFrame(tick);
    };
    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      scene.traverse(object => {
        const mesh = object as RenderableMesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose?.();
        for (const material of materialsFor(mesh)) material.dispose?.();
      });
      renderer.dispose();
      entityRef.current = null;
    };
  }, [modelKey, rotate]);

  return (
    <div ref={hostRef} className="relative min-h-0 w-full flex-1">
      <canvas ref={canvasRef} className="block size-full" />
      {status !== "ready" ? (
        <div className="pointer-events-none absolute inset-0 flex items-end justify-center px-4 pb-6">
          <p className="text-muted-foreground text-center text-[11px]">
            {status === "loading"
              ? t("loading")
              : status === "unsupported"
                ? t("noWebgl")
                : t("noModel")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
