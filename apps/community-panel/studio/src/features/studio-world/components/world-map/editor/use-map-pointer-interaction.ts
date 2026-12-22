import { useCallback } from "react";
import { toast } from "sonner";
import { type ZoneKind, movePolygonVertex, polygonBounds, validatePolygon } from "@/features/authoring-kernel/public";
import { patchMarker as patchMapMarker } from "@/features/studio-world/domain/commands";
import { applyWorldMapDragSample } from "@/features/studio-world/components/world-map/world-map-viewport-controller";
import { touchMidpoint, touchDistance } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMapToolState } from "@/features/studio-world/components/world-map/editor/use-map-tool-state";
import type { useMapKeyboard } from "@/features/studio-world/components/world-map/editor/use-map-keyboard";
import type { useMapSession } from "@/features/studio-world/components/world-map/editor/use-map-session";
import type { WorldMapWorkspaceProps } from "@/features/studio-world/components/world-map/editor/editor-model";
import type { useMarkerAuthoring } from "@/features/studio-world/components/world-map/editor/use-marker-authoring";
import type { useRegionCompletion } from "@/features/studio-world/components/world-map/editor/use-region-completion";

export function useMapPointerInteraction({
  viewport,
  cancelAnim,
  readOnly,
  svgRef,
  toWorld,
  tool,
  onSelection,
  createNpc,
  addMarker,
  drawing,
  setDrawing,
  completePolygon,
  t,
  setView,
  mapRef,
  patch,
  replace,
}: Pick<
  ReturnType<typeof useMapToolState>,
  "viewport" | "readOnly" | "svgRef" | "tool" | "drawing" | "setDrawing" | "t"
> &
  Pick<ReturnType<typeof useMapKeyboard>, "cancelAnim"> &
  Pick<ReturnType<typeof useMapSession>, "toWorld" | "setView" | "mapRef" | "patch" | "replace"> &
  Pick<WorldMapWorkspaceProps, "onSelection"> &
  Pick<ReturnType<typeof useMarkerAuthoring>, "createNpc" | "addMarker"> &
  Pick<ReturnType<typeof useRegionCompletion>, "completePolygon">) {
  const onPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      viewport.capturePointer(e.currentTarget, e.pointerId);
      viewport.setFollowing(false);
      cancelAnim();

      if (readOnly && e.pointerType === "touch") {
        viewport.trackTouchPointer(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
        });
        const pair = viewport.touchPair();
        const rect = svgRef.current?.getBoundingClientRect();
        if (pair && rect) {
          viewport.beginPinch({
            viewport: { width: rect.width, height: rect.height },
            startMidpoint: touchMidpoint(pair[0], pair[1], rect),
            startDistance: touchDistance(pair[0], pair[1]),
          });
          viewport.setDrag(null);
          return;
        }
      }

      const { x, z } = toWorld(e.clientX, e.clientY);
      const worldPerPx = viewport.getWorldPerPx();

      if (readOnly || tool === "select") {
        viewport.setDrag({ mode: "pan", lastX: e.clientX, lastY: e.clientY });
        if (!readOnly) onSelection(null);
        return;
      }
      if (tool === "npc") {
        void createNpc(x, z);
        return;
      }
      if (tool === "poi" || tool === "spawn") {
        addMarker(tool, x, z);
        return;
      }
      const vertex = { x: Math.round(x), z: Math.round(z) };
      const kind = tool as ZoneKind;
      if (!drawing || drawing.kind !== kind) {
        setDrawing({ kind, vertices: [vertex], cursor: vertex });
        onSelection(null);
        return;
      }
      const first = drawing.vertices[0];
      const closeDistance = first ? Math.hypot(vertex.x - first.x, vertex.z - first.z) : Number.POSITIVE_INFINITY;
      if (drawing.vertices.length >= 3 && closeDistance <= worldPerPx * 14) {
        completePolygon();
        return;
      }
      if (drawing.vertices.length >= 64) {
        toast.error(t("polygon.tooMany"));
        return;
      }
      if (drawing.vertices.some((point) => point.x === vertex.x && point.z === vertex.z)) {
        toast.error(t("polygon.duplicate"));
        return;
      }
      setDrawing({ ...drawing, vertices: [...drawing.vertices, vertex], cursor: vertex });
    },
    [
      readOnly,
      tool,
      toWorld,
      addMarker,
      createNpc,
      cancelAnim,
      viewport,
      drawing,
      completePolygon,
      onSelection,
      t,
      setDrawing,
      svgRef,
    ],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (readOnly && e.pointerType === "touch") {
        viewport.trackTouchPointer(e.pointerId, {
          x: e.clientX,
          y: e.clientY,
        });
        const pair = viewport.touchPair();
        const rect = svgRef.current?.getBoundingClientRect();
        if (viewport.inspectGestures().pinching && pair && rect) {
          viewport.updatePinch({
            currentMidpoint: touchMidpoint(pair[0], pair[1], rect),
            currentDistance: touchDistance(pair[0], pair[1]),
          });
          return;
        }
      }

      const drag = viewport.getDrag();
      if (drawing) {
        const point = toWorld(e.clientX, e.clientY);
        setDrawing((current) =>
          current ? { ...current, cursor: { x: Math.round(point.x), z: Math.round(point.z) } } : null,
        );
      }
      if (!drag) return;
      if (drag.mode === "pan") {
        const worldPerPx = viewport.getWorldPerPx();
        const dx = (e.clientX - drag.lastX) * worldPerPx;
        const dz = (e.clientY - drag.lastY) * worldPerPx;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        setView((v) => ({ ...v, cx: v.cx - dx, cz: v.cz - dz }));
        return;
      }
      const { x, z } = toWorld(e.clientX, e.clientY);
      if (drag.mode === "marker") {
        const nextMap = patchMapMarker(mapRef.current, drag.id, {
          x: Math.round(x),
          z: Math.round(z),
        });
        applyWorldMapDragSample(drag, nextMap, {
          patch: (next) => patch(() => next),
          replace: (next) => replace(() => next),
        });
      } else if (drag.mode === "vertex") {
        const zone = mapRef.current.zones.find((item) => item.id === drag.id);
        if (!zone) return;
        const vertices = movePolygonVertex(zone.vertices, drag.index, { x, z });
        if (!validatePolygon(vertices).ok) return;
        const nextMap = {
          ...mapRef.current,
          zones: mapRef.current.zones.map((item) =>
            item.id === drag.id ? { ...item, vertices, ...polygonBounds(vertices) } : item,
          ),
        };
        applyWorldMapDragSample(drag, nextMap, {
          patch: (next) => patch(() => next),
          replace: (next) => replace(() => next),
        });
      }
    },
    [readOnly, toWorld, patch, replace, drawing, viewport, mapRef, setDrawing, setView, svgRef],
  );

  const endDrag = useCallback(() => {
    viewport.setDrag(null);
    viewport.notifySettledView();
  }, [viewport]);

  const endPointer = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      viewport.releasePointer(e.pointerId);
      if (readOnly && e.pointerType === "touch") {
        if (viewport.inspectGestures().pinching) {
          viewport.endPinch();
          viewport.setDrag(null);
          return;
        }
      }
      endDrag();
    },
    [endDrag, readOnly, viewport],
  );
  const onPointerLeave = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      if (event.pointerType !== "touch") endDrag();
    },
    [endDrag],
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      viewport.setFollowing(false);
      const { x, z } = toWorld(e.clientX, e.clientY);
      const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      viewport.zoomAtPoint({ x, z }, factor);
    },
    [toWorld, viewport],
  );

  const startMarkerDrag = useCallback(
    (e: React.PointerEvent, id: string) => {
      e.stopPropagation();
      viewport.capturePointer(e.currentTarget, e.pointerId);
      onSelection({ type: "marker", id });
      if (!readOnly && tool === "select") {
        viewport.setDrag({ mode: "marker", id, recordHistory: true });
      }
    },
    [onSelection, readOnly, tool, viewport],
  );

  return {
    onPointerDown,
    onPointerMove,
    endPointer,
    onPointerLeave,
    onWheel,
    startMarkerDrag,
  };
}
