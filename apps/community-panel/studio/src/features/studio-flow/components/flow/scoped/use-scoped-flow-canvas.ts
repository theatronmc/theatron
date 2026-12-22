import { normalizeScopedFlow } from "@apeyron-engineering/shared-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import { useTranslations } from "next-intl";
import { type FlowCanvasTool } from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import {
  FLOW_EDGE_WAIT_DEFAULT_SECONDS,
  flowVocabularySpecs,
  scopedFlowDraftIssues,
  type FlowNodeSpec,
} from "@apeyron-engineering/shared-types";
import {
  canConnectStudioFlowPorts,
  studioDefaultConfig,
} from "@/features/studio-flow/components/flow/studio-flow-contract";
import { reactFlowWaitData } from "@/features/studio-flow/components/flow/flow-wait-edge";
import type { StoryResourceCreationRequest } from "@/features/studio-flow/components/story/story-authoring-model";
import { insertUnlinkedFlowNode } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import {
  toReactNode,
  toReactEdge,
  type FlowNodeData,
  flowOf,
  scopedEdgeOptions,
} from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import type { ScopedFlowEditorProps } from "@/features/studio-flow/components/flow/scoped/scoped-flow-editor-props";

export function useScopedFlowCanvas({
  vocabulary,
  authoredFlow,
  onChange,
}: Pick<ScopedFlowEditorProps, "vocabulary" | "onChange"> & {
  authoredFlow: ScopedFlowEditorProps["flow"];
}) {
  const t = useTranslations("FlowScoped");
  const nodeText = useFlowNodeText();
  const conditionLabel = t("editor.edgeCondition");
  const flow = useMemo(() => normalizeScopedFlow(vocabulary, authoredFlow), [vocabulary, authoredFlow]);
  const specs = useMemo(() => flowVocabularySpecs(vocabulary), [vocabulary]);
  const specByType = useMemo(() => new Map(specs.map((spec) => [spec.type, spec])), [specs]);
  const issues = useMemo(() => new Set(scopedFlowDraftIssues(flow).map((issue) => issue.nodeId)), [flow]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(
    flow.nodes.map((node) => toReactNode(node, specByType, issues)),
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    flow.edges.map((edge) => toReactEdge(edge, () => undefined, conditionLabel)),
  );
  const [selectedId, setSelectedId] = useState("");
  const [tool, setTool] = useState<FlowCanvasTool>("pan");
  const [storyResourceCreation, setStoryResourceCreation] = useState<{
    nodeId: string;
    request: StoryResourceCreationRequest;
  } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPosition, setPickerPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const { getViewport, setViewport, screenToFlowPosition } = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const nodesRef = useRef(nodes);
  const onChangeRef = useRef(onChange);
  nodesRef.current = nodes;
  onChangeRef.current = onChange;

  const selectedNode = nodes.find((node) => node.id === selectedId) ?? null;
  const selectedData = selectedNode?.data as unknown as FlowNodeData | undefined;

  const persist = useCallback(
    (nextNodes: Node[], nextEdges: Edge[]) => {
      onChange(flowOf(nextNodes, nextEdges));
    },
    [onChange],
  );

  const updateEdgeWait = useCallback(
    (edgeId: string, waitSeconds: number) => {
      setEdges((current) => {
        const next = current.map((edge) =>
          edge.id === edgeId ? { ...edge, data: { ...(edge.data ?? {}), waitSeconds } } : edge,
        );
        onChangeRef.current(flowOf(nodesRef.current, next));
        return next;
      });
    },
    [setEdges],
  );

  useEffect(() => {
    const nextNodes = flow.nodes.map((node) => toReactNode(node, specByType, issues));
    // Carry selection across graph rebuilds while editing the selected node.
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      // Preserve measured geometry across projection refreshes so React Flow retains handle bounds.
      return nextNodes.map((node) => ({
        ...node,
        measured: previous.get(node.id)?.measured,
        selected: previous.get(node.id)?.selected ?? false,
      }));
    });
    setEdges(flow.edges.map((edge) => toReactEdge(edge, updateEdgeWait, conditionLabel)));
    setSelectedId((current) => (nextNodes.some((node) => node.id === current) ? current : ""));
  }, [conditionLabel, flow.edges, flow.nodes, issues, setEdges, setNodes, specByType, updateEdgeWait]);

  const updateConfig = useCallback(
    (nodeId: string, config: Record<string, unknown>) => {
      setNodes((current) => {
        const next = current.map((node) => {
          if (node.id !== nodeId) return node;
          const data = node.data as unknown as FlowNodeData;
          return { ...node, data: { ...data, config } satisfies FlowNodeData };
        });
        persist(next, edges);
        return next;
      });
    },
    [edges, persist, setNodes],
  );

  const handleNodesDelete = useCallback(
    (deletedNodes: Node[]) => {
      const deletedIds = new Set(deletedNodes.map((node) => node.id));
      const nextNodes = nodes.filter((node) => !deletedIds.has(node.id));
      const nextEdges = edges.filter((edge) => !deletedIds.has(edge.source) && !deletedIds.has(edge.target));
      setNodes(nextNodes);
      setEdges(nextEdges);
      persist(nextNodes, nextEdges);
      setSelectedId((current) => (deletedIds.has(current) ? "" : current));
    },
    [edges, nodes, persist, setEdges, setNodes],
  );

  const addNodeFromPicker = useCallback(
    (spec: FlowNodeSpec) => {
      const viewport = getViewport();
      let x =
        pickerPosition?.x ??
        (selectedNode
          ? selectedNode.position.x + (selectedNode.measured?.width ?? 352) + 80
          : -viewport.x / viewport.zoom + 180);
      const y = pickerPosition?.y ?? (selectedNode ? selectedNode.position.y : -viewport.y / viewport.zoom + 160);
      if (!pickerPosition) {
        for (const candidate of [...nodes].sort((left, right) => left.position.x - right.position.x)) {
          if (
            x < candidate.position.x + (candidate.measured?.width ?? 352) + 40 &&
            x + 392 > candidate.position.x &&
            y < candidate.position.y + (candidate.measured?.height ?? 180) + 40 &&
            y + 220 > candidate.position.y
          ) {
            x = candidate.position.x + (candidate.measured?.width ?? 352) + 80;
          }
        }
      }
      const nodeId = `node:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
      const node: Node = toReactNode(
        { id: nodeId, nodeType: spec.type, config: studioDefaultConfig(spec), x, y },
        specByType,
        new Set(),
      );
      const insertion = insertUnlinkedFlowNode(nodes, edges, node);
      setNodes(insertion.nodes.map((item) => ({ ...item, selected: item.id === node.id })));
      setSelectedId(node.id);
      setPickerOpen(false);
      persist(insertion.nodes, insertion.edges);
    },
    [edges, getViewport, nodes, persist, pickerPosition, selectedNode, setNodes, specByType],
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      const source = nodes.find((node) => node.id === connection.source);
      const target = nodes.find((node) => node.id === connection.target);
      const sourceType = (source?.data as unknown as FlowNodeData | undefined)?.nodeType;
      const targetType = (target?.data as unknown as FlowNodeData | undefined)?.nodeType;
      return canConnectStudioFlowPorts(
        specByType,
        sourceType,
        connection.sourceHandle,
        targetType,
        connection.targetHandle,
      );
    },
    [nodes, specByType],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!isValidConnection(connection)) return;
      const sourceNodeType = (
        nodes.find((node) => node.id === connection.source)?.data as unknown as FlowNodeData | undefined
      )?.nodeType;
      const predicate = sourceNodeType?.startsWith("condition.") || sourceNodeType?.startsWith("objective.");
      if (
        predicate &&
        edges.some(
          (edge) =>
            edge.target === connection.target && (edge.targetHandle === "in" || edge.data?.targetPort === "condition"),
        )
      )
        return;
      const id = `edge:${connection.source}:${connection.target}:${Date.now().toString(36)}`;
      const nextEdges = addEdge(
        {
          ...connection,
          id,
          data: {
            ...reactFlowWaitData({ waitSeconds: predicate ? 0 : FLOW_EDGE_WAIT_DEFAULT_SECONDS }, updateEdgeWait),
          },
          ...scopedEdgeOptions,
          ...(predicate ? { type: "smoothstep", label: conditionLabel } : {}),
        },
        edges,
      );
      setEdges(nextEdges);
      persist(nodes, nextEdges);
    },
    [conditionLabel, edges, isValidConnection, nodes, persist, setEdges, updateEdgeWait],
  );

  const onDragStop = useCallback(
    (_event: unknown, node: Node) => {
      const nextNodes = nodes.map((item) => (item.id === node.id ? node : item));
      persist(nextNodes, edges);
    },
    [edges, nodes, persist],
  );

  return {
    t,
    nodeText,
    conditionLabel,
    specs,
    specByType,
    nodes,
    setNodes,
    onNodesChange,
    edges,
    setEdges,
    onEdgesChange,
    setSelectedId,
    tool,
    setTool,
    storyResourceCreation,
    setStoryResourceCreation,
    pickerOpen,
    setPickerOpen,
    setPickerPosition,
    getViewport,
    setViewport,
    screenToFlowPosition,
    canvasRef,
    cursor,
    selectedNode,
    selectedData,
    persist,
    updateEdgeWait,
    updateConfig,
    handleNodesDelete,
    addNodeFromPicker,
    isValidConnection,
    onConnect,
    onDragStop,
  };
}
