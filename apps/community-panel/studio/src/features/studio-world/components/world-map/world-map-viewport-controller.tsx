"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
  type RefObject,
} from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import {
  clampMapViewportSpan,
  pinchViewport,
  zoomMapViewportAtPoint,
  type MapViewport,
} from "@/features/authoring-kernel/public";

export type ViewportScreenPoint = { x: number; y: number };

export type PointerCaptureTarget = {
  setPointerCapture?: (pointerId: number) => void;
  releasePointerCapture?: (pointerId: number) => void;
};

export type WorldMapViewportDrag =
  | { mode: "pan"; lastX: number; lastY: number }
  | { mode: "marker"; id: string; recordHistory: boolean }
  | { mode: "vertex"; id: string; index: number; recordHistory: boolean }
  | null;

export function applyWorldMapDragSample<T>(
  drag: Extract<WorldMapViewportDrag, { mode: "marker" | "vertex" }>,
  next: T,
  operations: { patch: (value: T) => void; replace: (value: T) => void },
): void {
  if (drag.recordHistory) {
    operations.patch(next);
    drag.recordHistory = false;
  } else {
    operations.replace(next);
  }
}

type PinchGesture = {
  startView: MapViewport;
  viewport: { width: number; height: number };
  startMidpoint: ViewportScreenPoint;
  startDistance: number;
};

export type WorldMapViewportState = {
  view: MapViewport;
  size: { w: number; h: number };
};

type ViewUpdater =
  | MapViewport
  | ((current: MapViewport) => MapViewport);

export type WorldMapViewportActions = {
  svgRef: RefObject<SVGSVGElement | null>;
  getView: () => MapViewport;
  getWorldPerPx: () => number;
  setView: (next: ViewUpdater) => void;
  setSize: (size: { w: number; h: number }) => void;
  toWorld: (clientX: number, clientY: number) => { x: number; z: number };
  cancelAnimation: () => void;
  animateTo: (cx: number, cz: number, span: number) => void;
  focusPoint: (x: number, z: number, span?: number) => void;
  fitBounds: (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    pad?: number,
  ) => void;
  zoomFromCenter: (factor: number) => void;
  zoomAtPoint: (
    point: { x: number; z: number },
    factor: number,
  ) => void;
  setFollowing: (following: boolean) => void;
  isFollowing: () => boolean;
  isAnimating: () => boolean;
  notifySettledView: () => void;
  subscribeSettledView: (listener: (view: MapViewport) => void) => () => void;
  getDrag: () => WorldMapViewportDrag;
  setDrag: (drag: WorldMapViewportDrag) => void;
  capturePointer: (target: PointerCaptureTarget, pointerId: number) => void;
  releasePointer: (pointerId: number) => void;
  trackTouchPointer: (pointerId: number, point: ViewportScreenPoint) => void;
  touchPair: () => readonly [ViewportScreenPoint, ViewportScreenPoint] | null;
  beginPinch: (input: {
    viewport: { width: number; height: number };
    startMidpoint: ViewportScreenPoint;
    startDistance: number;
  }) => void;
  updatePinch: (input: {
    currentMidpoint: ViewportScreenPoint;
    currentDistance: number;
  }) => void;
  endPinch: () => void;
  resetGestures: () => void;
  inspectGestures: () => { pointers: number; pinching: boolean };
};

const WorldMapViewportStoreContext =
  createContext<StoreApi<WorldMapViewportState> | null>(null);
const WorldMapViewportActionsContext =
  createContext<WorldMapViewportActions | null>(null);

function requireStore(
  store: StoreApi<WorldMapViewportState> | null,
): StoreApi<WorldMapViewportState> {
  if (!store) throw new Error("World Map viewport hooks require a provider.");
  return store;
}

function requireActions(
  actions: WorldMapViewportActions | null,
): WorldMapViewportActions {
  if (!actions) throw new Error("World Map viewport hooks require a provider.");
  return actions;
}

function createViewportActions(
  store: StoreApi<WorldMapViewportState>,
): WorldMapViewportActions {
  const svgRef = { current: null } as RefObject<SVGSVGElement | null>;
  const touchPointers = new Map<number, ViewportScreenPoint>();
  const capturedPointers = new Map<number, PointerCaptureTarget>();
  let pinch: PinchGesture | null = null;
  let following = false;
  let animationFrame: number | null = null;
  let drag: WorldMapViewportDrag = null;
  const settledViewListeners = new Set<(view: MapViewport) => void>();

  const setView = (next: ViewUpdater) => {
    store.setState((state) => ({
      view: typeof next === "function" ? next(state.view) : next,
    }));
  };

  const cancelAnimation = () => {
    if (animationFrame == null) return;
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  };

  const animateTo = (cx: number, cz: number, span: number) => {
    const target = { cx, cz, span: clampMapViewportSpan(span) };
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    cancelAnimation();
    if (reduce) {
      setView(target);
      return;
    }
    const from = { ...store.getState().view };
    const startedAt = performance.now();
    const duration = 340;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setView({
        cx: from.cx + (target.cx - from.cx) * eased,
        cz: from.cz + (target.cz - from.cz) * eased,
        span: from.span + (target.span - from.span) * eased,
      });
      animationFrame =
        progress < 1 ? requestAnimationFrame(tick) : null;
      if (progress === 1) {
        for (const listener of settledViewListeners) {
          listener(store.getState().view);
        }
      }
    };
    animationFrame = requestAnimationFrame(tick);
  };

  const actions: WorldMapViewportActions = {
    svgRef,
    getView: () => store.getState().view,
    getWorldPerPx: () => {
      const { view, size } = store.getState();
      return view.span / size.w;
    },
    setView,
    setSize: (size) => store.setState({ size }),
    toWorld: (clientX, clientY) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, z: 0 };
      const point = svg.createSVGPoint();
      point.x = clientX;
      point.y = clientY;
      const matrix = svg.getScreenCTM();
      if (!matrix) return { x: 0, z: 0 };
      const world = point.matrixTransform(matrix.inverse());
      return { x: world.x, z: world.y };
    },
    cancelAnimation,
    animateTo,
    focusPoint: (x, z, span) => {
      animateTo(x, z, span ?? store.getState().view.span);
    },
    fitBounds: (x1, z1, x2, z2, pad = 1.3) => {
      const { size } = store.getState();
      const aspect = size.h / size.w || 1;
      const width = Math.abs(x2 - x1);
      const height = Math.abs(z2 - z1);
      animateTo(
        (x1 + x2) / 2,
        (z1 + z2) / 2,
        Math.max(width, height / aspect) * pad,
      );
    },
    zoomFromCenter: (factor) => {
      following = false;
      cancelAnimation();
      setView((current) => ({
        ...current,
        span: clampMapViewportSpan(current.span * factor),
      }));
    },
    zoomAtPoint: (point, factor) => {
      following = false;
      cancelAnimation();
      setView((current) => zoomMapViewportAtPoint(current, point, factor));
    },
    setFollowing: (next) => {
      following = next;
    },
    isFollowing: () => following,
    isAnimating: () => animationFrame != null,
    notifySettledView: () => {
      for (const listener of settledViewListeners) {
        listener(store.getState().view);
      }
    },
    subscribeSettledView: (listener) => {
      settledViewListeners.add(listener);
      return () => settledViewListeners.delete(listener);
    },
    getDrag: () => drag,
    setDrag: (next) => {
      drag = next;
    },
    capturePointer: (target, pointerId) => {
      try {
        target.setPointerCapture?.(pointerId);
        capturedPointers.set(pointerId, target);
      } catch {
        // Detached elements cannot capture pointers.
      }
    },
    releasePointer: (pointerId) => {
      const target = capturedPointers.get(pointerId);
      capturedPointers.delete(pointerId);
      try {
        target?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer cancellation may have already released capture.
      }
      touchPointers.delete(pointerId);
      if (pinch) pinch = null;
    },
    trackTouchPointer: (pointerId, point) => {
      touchPointers.set(pointerId, point);
    },
    touchPair: () => {
      const points = [...touchPointers.values()];
      return points.length >= 2 ? [points[0]!, points[1]!] : null;
    },
    beginPinch: (input) => {
      pinch = { ...input, startView: { ...store.getState().view } };
    },
    updatePinch: ({ currentMidpoint, currentDistance }) => {
      if (!pinch) return;
      setView(
        pinchViewport({
          startView: pinch.startView,
          viewport: pinch.viewport,
          startMidpoint: pinch.startMidpoint,
          currentMidpoint,
          startDistance: pinch.startDistance,
          currentDistance,
        }),
      );
    },
    endPinch: () => {
      pinch = null;
    },
    resetGestures: () => {
      for (const [pointerId, target] of capturedPointers) {
        try {
          target.releasePointerCapture?.(pointerId);
        } catch {
          // Teardown may have already released capture.
        }
      }
      capturedPointers.clear();
      touchPointers.clear();
      pinch = null;
      drag = null;
    },
    inspectGestures: () => ({
      pointers: touchPointers.size,
      pinching: pinch !== null,
    }),
  };

  return actions;
}

export function WorldMapViewportProvider({
  initialView = { cx: 0, cz: 0, span: 200 },
  children,
}: PropsWithChildren<{ initialView?: MapViewport }>) {
  const [store] = useState(() =>
    createStore<WorldMapViewportState>(() => ({
      view: initialView,
      size: { w: 800, h: 600 },
    })),
  );
  const [actions] = useState(() => createViewportActions(store));

  useEffect(
    () => () => {
      actions.cancelAnimation();
      actions.resetGestures();
    },
    [actions],
  );

  return (
    <WorldMapViewportStoreContext.Provider value={store}>
      <WorldMapViewportActionsContext.Provider value={actions}>
        {children}
      </WorldMapViewportActionsContext.Provider>
    </WorldMapViewportStoreContext.Provider>
  );
}

export function useWorldMapViewportState<T>(
  selector: (state: WorldMapViewportState) => T,
): T {
  return useStore(requireStore(useContext(WorldMapViewportStoreContext)), selector);
}

export function useWorldMapViewportActions(): WorldMapViewportActions {
  return requireActions(useContext(WorldMapViewportActionsContext));
}
