import { useCallback, useEffect, useMemo, useRef } from "react";
import { useEdgesState, type Edge } from "@xyflow/react";
import { flowPageNodeSpecFor, nodeFamily } from "@apeyron-engineering/shared-types";
import { flowCanvasTargetHandle } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { reactFlowWaitData } from "@/features/studio-flow/components/flow/flow-wait-edge";
import { STANDING_HANDLE, PORT_COLOR } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { FlowPageCanvasProps } from "@/features/studio-flow/components/flow/canvas/canvas-model";

export function usePageCanvasEdges({
  page,
  onChange,
  serverId,
}: Pick<FlowPageCanvasProps, "page" | "onChange" | "serverId">) {
  // Read the latest page when editing a wait without rebuilding the edges.
  const latestPage = useRef(page);
  const latestOnChange = useRef(onChange);
  useEffect(() => {
    latestPage.current = page;
    latestOnChange.current = onChange;
  });
  const updateWait = useCallback((edgeId: string, waitSeconds: number) => {
    const current = latestPage.current;
    latestOnChange.current({
      ...current,
      edges: current.edges.map((edge) => {
        if (edge.id !== edgeId) return edge;
        const next = { ...edge };
        delete next.waitSeconds;
        return waitSeconds > 0 ? { ...next, waitSeconds } : next;
      }),
    });
  }, []);
  const projectedEdges = useMemo<Edge[]>(
    () =>
      page.edges.map((edge) => {
        const source = page.nodes.find((node) => node.id === edge.source);
        const sourceType = source?.nodeType ?? "";
        if (sourceType === "npc" && page.nodes.find((node) => node.id === edge.target)?.nodeType === "placement") {
          return {
            id: edge.id,
            source: edge.source,
            sourceHandle: STANDING_HANDLE,
            target: edge.target,
            targetHandle: STANDING_HANDLE,
            type: "default",
            className: "static-attribute-edge",
            style: { stroke: "var(--muted-foreground)", strokeWidth: 2, strokeDasharray: "2 7" },
            markerEnd: { type: "arrow" as const, color: "var(--muted-foreground)", width: 16, height: 16 },
          };
        }
        const kind =
          (source && flowPageNodeSpecFor(source)?.ports.find((port) => port.id === edge.sourcePort)?.kind) ??
          nodeFamily(sourceType)?.ports.find((port) => port.id === edge.sourcePort)?.kind ??
          "execution";
        return {
          id: edge.id,
          source: edge.source,
          sourceHandle: edge.sourcePort,
          target: edge.target,
          targetHandle: flowCanvasTargetHandle(
            page.nodes.find((node) => node.id === edge.target)?.nodeType ?? "",
            edge.targetPort,
          ),
          ...(kind === "execution"
            ? { type: "wait", data: reactFlowWaitData(edge, updateWait) }
            : { type: "smoothstep" }),
          markerEnd: { type: "arrowclosed" as const, color: PORT_COLOR[kind] },
          style: { stroke: PORT_COLOR[kind], strokeWidth: 2.5 },
        };
      }),
    [page.edges, page.nodes, updateWait],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(projectedEdges);
  const canvasContext = useMemo(() => {
    const placements = new Set(page.nodes.filter((node) => node.nodeType === "placement").map((node) => node.id));
    return {
      serverId,
      standingNpcIds: new Set(page.edges.filter((edge) => placements.has(edge.target)).map((edge) => edge.source)),
    };
  }, [page.edges, page.nodes, serverId]);

  return {
    projectedEdges,
    edges,
    setEdges,
    onEdgesChange,
    canvasContext,
  };
}
