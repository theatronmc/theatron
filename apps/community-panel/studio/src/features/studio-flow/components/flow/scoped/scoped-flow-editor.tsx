"use client";

import { motionMs } from "@apeyron-engineering/shared-components/motion";
import { type ClipboardEvent } from "react";
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, type Node } from "@xyflow/react";
import { ChevronLeft } from "lucide-react";
import { toast } from "sonner";
import {
  FlowCanvasAddButton,
  FlowCanvasMiniMap,
  FlowCanvasToolDock,
  INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX,
  flowCanvasToolProps,
  flowCategoryColor,
  viewportXRevealingNode,
} from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import { editingFlowText } from "@/features/studio-flow/components/flow/flow-clipboard";
import {
  ScopedFlowClipboardError,
  copyScopedFlowSelection,
  pasteScopedFlowSelection,
} from "@/features/studio-flow/components/flow/scoped-flow-clipboard";
import { ScopedFlowNodePicker } from "@/features/studio-flow/components/flow/scoped-flow-node-picker";
import { FlowWaitEdge } from "@/features/studio-flow/components/flow/flow-wait-edge";
import { StoryNodeStateCreator } from "@/features/studio-flow/components/story/story-node-state-creator";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import { ScopedNode } from "@/features/studio-flow/components/flow/scoped/scoped-node";
import {
  SCOPED_NODE_WIDTH_PX,
  flowOf,
  toReactNode,
  toReactEdge,
  scopedEdgeOptions,
  type FlowNodeData,
} from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import { NodeInspector } from "@/features/studio-flow/components/flow/scoped/node-inspector";
import type { ScopedFlowEditorProps } from "@/features/studio-flow/components/flow/scoped/scoped-flow-editor-props";
import { useScopedFlowCanvas } from "@/features/studio-flow/components/flow/scoped/use-scoped-flow-canvas";

const nodeTypes = { scoped: ScopedNode };

const edgeTypes = { wait: FlowWaitEdge };

export function ScopedFlowEditor(props: Readonly<ScopedFlowEditorProps>) {
  return (
    <ReactFlowProvider>
      <ScopedFlowCanvas {...props} />
    </ReactFlowProvider>
  );
}

function ScopedFlowCanvas({
  serverId,
  vocabulary,
  flow: authoredFlow,
  destinations = [],
  storyResources = [],
  onCreateStoryResource,
  onChange,
}: Readonly<ScopedFlowEditorProps>) {
  const {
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
  } = useScopedFlowCanvas({
    vocabulary,
    authoredFlow,
    onChange,
  });

  const revealBesideInspector = (node: Node) => {
    if (window.innerWidth < INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX) return;
    requestAnimationFrame(() => {
      const canvasWidth = canvasRef.current?.clientWidth;
      if (!canvasWidth) return;
      const viewport = getViewport();
      const x = viewportXRevealingNode({
        viewport,
        nodeX: node.position.x,
        nodeWidth: node.measured?.width ?? SCOPED_NODE_WIDTH_PX,
        canvasWidth,
      });
      if (x !== null) void setViewport({ ...viewport, x }, { duration: motionMs("--duration-fast", 250) });
    });
  };

  const copySelection = (event: ClipboardEvent<HTMLElement>) => {
    if (editingFlowText(event.target)) return;
    const ids = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    if (!ids.size) return;
    event.preventDefault();
    const current = flowOf(nodes, edges);
    const text = copyScopedFlowSelection(current, ids, { serverId, vocabulary });
    if (text) event.clipboardData.setData("text/plain", text);
    else toast.info(t("clipboard.startNodeNotCopyable"));
  };

  const pasteSelection = (event: ClipboardEvent<HTMLElement>) => {
    if (editingFlowText(event.target)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = screenToFlowPosition(
      cursor.current ?? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
    );
    try {
      const pasted = pasteScopedFlowSelection(
        event.clipboardData.getData("text/plain"),
        { serverId, vocabulary },
        position,
      );
      if (!pasted) return;
      event.preventDefault();
      const nextNodes = [
        ...nodes.map((node) => ({ ...node, selected: false })),
        ...pasted.nodes.map((node) => ({
          ...toReactNode(node, specByType, new Set()),
          selected: true,
        })),
      ];
      const nextEdges = [...edges, ...pasted.edges.map((edge) => toReactEdge(edge, updateEdgeWait, conditionLabel))];
      setNodes(nextNodes);
      setEdges(nextEdges);
      persist(nextNodes, nextEdges);
      const [onlyPasted] = pasted.nodes;
      setSelectedId(pasted.nodes.length === 1 && onlyPasted ? onlyPasted.id : "");
    } catch (error) {
      event.preventDefault();
      toast.error(
        error instanceof ScopedFlowClipboardError ? t(`clipboard.${error.reason}`) : t("clipboard.pasteFailed"),
      );
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      <main className="relative min-w-0 flex-1 bg-surface">
        <div
          ref={canvasRef}
          role="application"
          tabIndex={0}
          aria-label={t("editor.canvas")}
          className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
          onCopy={copySelection}
          onPaste={pasteSelection}
          onPointerMove={(event) => {
            cursor.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerLeave={() => {
            cursor.current = null;
          }}
        >
          <ReactFlow
            {...flowCanvasToolProps(tool)}
            zoomOnDoubleClick={false}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodesDelete={handleNodesDelete}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onNodeClick={(_, node) => {
              setStoryResourceCreation(null);
              setSelectedId(node.id);
            }}
            onSelectionChange={({ nodes: selectedNodes }) => {
              const only = selectedNodes.length === 1 ? selectedNodes[0] : null;
              setSelectedId(only?.id ?? "");
              if (!only) setStoryResourceCreation(null);
              else revealBesideInspector(only);
            }}
            onNodeDragStop={onDragStop}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              const pane = event.currentTarget as HTMLElement | null;
              if (!pane) return;
              const bounds = pane.getBoundingClientRect();
              const viewport = getViewport();
              setPickerPosition({
                x: (event.clientX - bounds.left - viewport.x) / viewport.zoom,
                y: (event.clientY - bounds.top - viewport.y) / viewport.zoom,
              });
              setPickerOpen(true);
            }}
            defaultEdgeOptions={scopedEdgeOptions}
            connectionLineStyle={{ stroke: "var(--primary)", strokeWidth: 2.5 }}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--border)" />
            <FlowCanvasMiniMap
              nodeColor={(node) => flowCategoryColor((node.data as unknown as FlowNodeData).category)}
            />
          </ReactFlow>
          <FlowCanvasToolDock tool={tool} onToolChange={setTool} />
          <FlowCanvasAddButton
            label={t("editor.addNode")}
            className="absolute top-4 right-4 z-10"
            onClick={() => {
              setPickerPosition(null);
              setPickerOpen(true);
            }}
          />
        </div>
      </main>

      <InspectorReveal
        open={Boolean(selectedNode && selectedData)}
        contentKey={selectedNode?.id}
        className="absolute inset-y-0 right-0 z-20 md:relative md:order-2"
      >
        {selectedNode && selectedData ? (
          <aside aria-label={t("editor.settingsPanel")} className="bg-surface/80 h-full w-full overflow-y-auto p-5">
            <div className="mb-4 space-y-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("editor.settings")}
                  </p>
                  <h2 className="mt-1 text-sm font-semibold">
                    {storyResourceCreation?.nodeId === selectedNode.id
                      ? t("editor.createState")
                      : nodeText.kindLabel(selectedData.nodeType, selectedData.label)}
                  </h2>
                </div>
              </div>
              {storyResourceCreation?.nodeId === selectedNode.id ? (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
                  onClick={() => setStoryResourceCreation(null)}
                >
                  <ChevronLeft className="size-4" /> {t("editor.backToSettings")}
                </button>
              ) : null}
            </div>
            {storyResourceCreation?.nodeId === selectedNode.id ? (
              <StoryNodeStateCreator
                existing={storyResources}
                request={storyResourceCreation.request}
                onCreate={(resource) => {
                  onCreateStoryResource?.(resource);
                  storyResourceCreation.request.useResource(resource);
                  setStoryResourceCreation(null);
                }}
              />
            ) : (
              <NodeInspector
                data={selectedData}
                serverId={serverId}
                vocabulary={vocabulary}
                destinations={destinations}
                storyResources={storyResources}
                onRequestStoryResource={
                  onCreateStoryResource
                    ? (request) => setStoryResourceCreation({ nodeId: selectedNode.id, request })
                    : undefined
                }
                onChange={(config) => updateConfig(selectedNode.id, config)}
              />
            )}
          </aside>
        ) : null}
      </InspectorReveal>

      <ScopedFlowNodePicker
        open={pickerOpen}
        specs={specs}
        onPick={addNodeFromPicker}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
}
