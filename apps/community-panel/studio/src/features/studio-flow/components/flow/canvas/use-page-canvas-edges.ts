import { useCallback, useEffect, useMemo, useRef } from "react";
import { useEdgesState, type Edge } from "@xyflow/react";
import { useTranslations } from "next-intl";
import { flowPageNodeSpecFor, incompatibleConnections, nodeFamily } from "@apeyron-engineering/shared-types";
import { flowCanvasTargetHandle } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { reactFlowWaitData } from "@/features/studio-flow/components/flow/flow-wait-edge";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { STANDING_HANDLE, PORT_COLOR } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { incompatibleConnectionMessage } from "@/features/studio-flow/components/flow/canvas/incompatible-connection-message";
import type { FlowPageCanvasProps } from "@/features/studio-flow/components/flow/canvas/canvas-model";

const INCOMPATIBLE_COLOR = "var(--destructive-text)";

export function usePageCanvasEdges({
  page,
  onChange,
  serverId,
}: Pick<FlowPageCanvasProps, "page" | "onChange" | "serverId">) {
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
  const t = useTranslations("FlowCanvas");
  const { kindLabel } = useFlowNodeText();
  const reasons = useMemo(
    () =>
      new Map(
        incompatibleConnections(page).map(({ edge, reason }) => [
          edge.id,
          incompatibleConnectionMessage(page, reason, t, kindLabel),
        ]),
      ),
    [page, t, kindLabel],
  );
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
        const incompatibility = reasons.get(edge.id);
        const color = incompatibility ? INCOMPATIBLE_COLOR : PORT_COLOR[kind];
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
            ? { type: "wait", data: { ...reactFlowWaitData(edge, updateWait), incompatibility } }
            : { type: "link", data: { incompatibility } }),
          ...(incompatibility ? { ariaLabel: incompatibility } : {}),
          markerEnd: { type: "arrowclosed" as const, color },
          style: { stroke: color, strokeWidth: 2.5 },
        };
      }),
    [page.edges, page.nodes, reasons, updateWait],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(projectedEdges);
  const standing = useMemo(() => {
    const placements = new Set(page.nodes.filter((node) => node.nodeType === "placement").map((node) => node.id));
    return page.edges
      .filter((edge) => placements.has(edge.target))
      .map((edge) => edge.source)
      .join("\n");
  }, [page.edges, page.nodes]);
  const canvasContext = useMemo(
    () => ({ serverId, standingNpcIds: new Set(standing ? standing.split("\n") : []) }),
    [standing, serverId],
  );

  return {
    projectedEdges,
    edges,
    setEdges,
    onEdgesChange,
    canvasContext,
  };
}
