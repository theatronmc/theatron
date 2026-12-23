import { useEffect, useRef } from "react";
import { isCanvasNode } from "@/features/studio-flow/components/flow/page-dialogues";
import { toReactNode, clampCoordinate } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";
import type { FlowPageCanvasProps } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasEdges } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-edges";
import { keepUnchangedNodeData } from "@/features/studio-flow/components/flow/canvas/canvas-node-data";

export function usePageCanvasSynchronization({
  pastedSelection,
  setNodes,
  page,
  setEdges,
  projectedEdges,
  setViewport,
  focusNodeId,
  lastFocused,
  focusRequest,
  setEditorNodeId,
  authoredViewportGesture,
  setSelectedId,
  nodesInitialized,
  canvasRef,
}: Pick<
  ReturnType<typeof usePageCanvasState>,
  | "pastedSelection"
  | "setNodes"
  | "setViewport"
  | "lastFocused"
  | "setEditorNodeId"
  | "authoredViewportGesture"
  | "setSelectedId"
  | "nodesInitialized"
  | "canvasRef"
> &
  Pick<FlowPageCanvasProps, "page" | "focusNodeId" | "focusRequest"> &
  Pick<ReturnType<typeof usePageCanvasEdges>, "setEdges" | "projectedEdges">) {
  useEffect(() => {
    const pasted = pastedSelection.current;
    pastedSelection.current = null;
    setNodes((current) =>
      page.nodes.filter(isCanvasNode).map((node) => {
        const previous = current.find((candidate) => candidate.id === node.id);
        return {
          ...previous,
          ...keepUnchangedNodeData(previous, toReactNode(node)),
          selected: pasted ? pasted.nodes.has(node.id) : previous?.selected,
        };
      }),
    );
    setEdges((current) =>
      projectedEdges.map((edge) => ({
        ...edge,
        selected: pasted ? pasted.edges.has(edge.id) : current.find((candidate) => candidate.id === edge.id)?.selected,
      })),
    );
  }, [page.nodes, projectedEdges, setNodes, setEdges, pastedSelection]);
  const { x: savedX, y: savedY, zoom: savedZoom } = page.viewport;
  useEffect(() => setViewport({ x: savedX, y: savedY, zoom: savedZoom }), [savedX, savedY, savedZoom, setViewport]);
  useEffect(() => {
    if (!focusNodeId) {
      lastFocused.current = undefined;
      return;
    }
    const target = page.nodes.find((node) => node.id === focusNodeId);
    const requestKey = `${focusNodeId}:${focusRequest}`;
    if (!target || lastFocused.current === requestKey) return;
    if (!isCanvasNode(target)) {
      lastFocused.current = requestKey;
      setEditorNodeId(target.id);
      return;
    }
    authoredViewportGesture.current = false;
    setSelectedId(target.id);
    setNodes((current) => current.map((node) => ({ ...node, selected: node.id === target.id })));
    setViewport({ x: clampCoordinate(160 - target.x), y: clampCoordinate(120 - target.y), zoom: 1 });
    if (!nodesInitialized) return;
    const frame = requestAnimationFrame(() => {
      const element = [...(canvasRef.current?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [])].find(
        (node) => node.dataset.id === target.id,
      );
      if (element) {
        element.focus({ preventScroll: true });
        lastFocused.current = requestKey;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [
    focusNodeId,
    focusRequest,
    nodesInitialized,
    page.nodes,
    setNodes,
    authoredViewportGesture,
    canvasRef,
    lastFocused,
    setEditorNodeId,
    setSelectedId,
    setViewport,
  ]);
  const framedPage = useRef<string | null>(null);
  useEffect(() => {
    if (focusNodeId || framedPage.current === page.pageId || !page.nodes.length) return;
    framedPage.current = page.pageId;
    const { x, y, zoom } = page.viewport;
    if (x !== 0 || y !== 0 || zoom !== 1 || !page.nodes.some((node) => node.x < 0 || node.y < 0)) return;
    authoredViewportGesture.current = false;
    setViewport({
      x: clampCoordinate(80 - Math.min(...page.nodes.map((node) => node.x))),
      y: clampCoordinate(80 - Math.min(...page.nodes.map((node) => node.y))),
      zoom: 1,
    });
  }, [focusNodeId, page.nodes, page.pageId, page.viewport, authoredViewportGesture, setViewport]);
}
