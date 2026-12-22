"use client";

import { createContext, useCallback, useEffect, useRef, type ReactNode } from "react";
import type * as THREE from "three";

// One offscreen WebGL context per screen. Each visible preview receives a bitmap after a
// synchronous render; cards need neither their own WebGL context nor an animation loop.
type Draw = (
  createRenderer: () => THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
) => boolean;
export const PreviewContext = createContext<Draw | null>(null);

export function ItemPreviewProvider({ children }: Readonly<{ children: ReactNode }>) {
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  const unavailable = useRef(false);
  const draw = useCallback<Draw>((createRenderer, scene, camera, canvas) => {
    if (unavailable.current) return false;
    try {
      renderer.current ??= createRenderer();
      const gl = renderer.current;
      gl.setSize(canvas.width, canvas.height, false);
      gl.setClearColor(0x000000, 0);
      gl.render(scene, camera);
      const output = canvas.getContext("2d");
      if (!output) return false;
      output.clearRect(0, 0, canvas.width, canvas.height);
      output.drawImage(gl.domElement, 0, 0);
      return true;
    } catch {
      unavailable.current = true;
      return false;
    }
  }, []);
  useEffect(
    () => () => {
      renderer.current?.dispose();
      renderer.current?.forceContextLoss();
      renderer.current = null;
      unavailable.current = false;
    },
    [],
  );
  return <PreviewContext.Provider value={draw}>{children}</PreviewContext.Provider>;
}
