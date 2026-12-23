"use client";

import { useMemo, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { FLOW_BOOK_CANVAS_LIMITS, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import {
  FlowCanvasAddButton,
  FlowCanvasMiniMap,
  FlowCanvasToolDock,
  flowCanvasToolProps,
  flowCategoryColor,
} from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import { editingFlowText } from "@/features/studio-flow/components/flow/flow-clipboard";
import { FlowLinkEdge } from "@/features/studio-flow/components/flow/flow-link-edge";
import { FlowWaitEdge } from "@/features/studio-flow/components/flow/flow-wait-edge";
import { PageNodeEditor } from "@/features/studio-flow/components/flow/page-node-editors";
import { PageNode } from "@/features/studio-flow/components/flow/canvas/page-node";
import { NpcCardNode, PlacementCardNode } from "@/features/studio-flow/components/flow/canvas/npc-placement-nodes";
import {
  type FlowPageCanvasProps,
  canvasNodeSpec,
  type PageCanvasNode,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { CanvasInspector } from "@/features/studio-flow/components/flow/canvas/canvas-inspector";
import { CanvasNodePicker } from "@/features/studio-flow/components/flow/canvas/canvas-node-picker";
import { CanvasPlacementDialog } from "@/features/studio-flow/components/flow/canvas/canvas-placement-dialog";
import { CanvasRemovalDialog } from "@/features/studio-flow/components/flow/canvas/canvas-removal-dialog";
import { PageCanvasContext } from "@/features/studio-flow/components/flow/canvas/page-canvas-context";
import { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";
import { usePageCanvasEdges } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-edges";
import { usePageCanvasSynchronization } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-synchronization";
import { usePageCanvasClipboard } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-clipboard";
import { usePageCanvasConnection } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-connection";
import { usePageCanvasExtensionRows } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-extension-rows";
import { usePageCanvasFlowEvents } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-flow-events";
import { usePageCanvasInspector } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-inspector";
import { usePageCanvasNodeStatus } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-node-status";
import { usePageCanvasNodeInsertion } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-node-insertion";
import { usePageCanvasRemoval } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-removal";
import { usePageCanvasTourZoom } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-tour-zoom";

const nodeTypes = { page: PageNode, npc: NpcCardNode, placement: PlacementCardNode };
const edgeTypes = { wait: FlowWaitEdge, link: FlowLinkEdge };

export function FlowPageCanvas(props: Readonly<FlowPageCanvasProps>) {
  return (
    <ReactFlowProvider>
      <PageCanvas {...props} />
    </ReactFlowProvider>
  );
}

const CLICK_SLIP_PX = 4;
const EMPTY_REFERENCE_PAGES: FlowPageBody[] = [];

function PageCanvas({
  compositionId,
  serverId,
  page,
  savedPage,
  isDirty,
  referencePages = EMPTY_REFERENCE_PAGES,
  disabled,
  onChange,
  onExpandObjective,
  onReorderObjective,
  nodeIndex = [],
  onOpenNode,
  focusNodeId,
  focusRequest = 0,
  storyResources = [],
  onStageStoryResource,
  tourZoom = false,
}: Readonly<FlowPageCanvasProps>) {
  const t = useTranslations("FlowCanvas");
  const state = usePageCanvasState({ page, savedPage, isDirty, onChange, referencePages, serverId });
  const { catalog, extensionRows } = usePageCanvasExtensionRows({
    page,
    serverId,
    pickerOpen: state.pickerOpen,
    selectedExtension: state.selectedExtension,
  });
  const canvasNodes = usePageCanvasNodeStatus({ page, serverId, nodes: state.displayNodes });
  const { projectedEdges, edges, setEdges, onEdgesChange, canvasContext } = usePageCanvasEdges({
    page,
    onChange,
    serverId,
  });

  usePageCanvasSynchronization({
    pastedSelection: state.pastedSelection,
    setNodes: state.setNodes,
    page,
    setEdges,
    projectedEdges,
    setViewport: state.setViewport,
    focusNodeId,
    lastFocused: state.lastFocused,
    focusRequest,
    setEditorNodeId: state.setEditorNodeId,
    authoredViewportGesture: state.authoredViewportGesture,
    setSelectedId: state.setSelectedId,
    nodesInitialized: state.nodesInitialized,
    canvasRef: state.canvasRef,
  });

  const clearSelection = () => {
    state.setSelectedId("");
    state.setNodes((current) => current.map((node) => ({ ...node, selected: false })));
  };
  usePageCanvasTourZoom({ tourZoom, state, clearSelection });
  const inspector = usePageCanvasInspector({ state, clearSelection });
  const removal = usePageCanvasRemoval({
    page,
    allPages: state.allPages,
    selectedId: state.selectedId,
    projectedEdges,
    setNodes: state.setNodes,
    setEdges,
    onChange,
    clearSelection,
  });
  const addNode = usePageCanvasNodeInsertion({ page, onChange, state });
  const connection = usePageCanvasConnection({ page, onChange, setConnectionError: state.setConnectionError });
  const pageContext = useMemo(
    () => ({ ...canvasContext, connectionInProgress: connection.connectionInProgress }),
    [canvasContext, connection.connectionInProgress],
  );
  const clipboard = usePageCanvasClipboard({ page, compositionId, disabled, onChange, state });
  const flowEvents = usePageCanvasFlowEvents({ page, disabled, onChange, state });

  const { authoredViewportGesture, cursor } = state;
  const editorNode = page.nodes.find((node) => node.id === state.editorNodeId);
  const atNodeLimit = page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes;
  const openPicker = (position: { x: number; y: number } | null) => {
    state.setPickerPosition(position);
    state.setPickerOpen(true);
  };
  const closePicker = () => {
    state.setPickerPosition(null);
    state.setPickerOpen(false);
  };
  const undoRedoOnKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || editingFlowText(event.target) || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && !(event.ctrlKey && key === "y")) return;
    event.preventDefault();
    event.stopPropagation();
    state.restoreHistory(key === "y" || event.shiftKey ? "redo" : "undo");
  };

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
      role="presentation"
      inert={disabled || undefined}
      onKeyDown={undoRedoOnKeyDown}
    >
      <Presence
        show={Boolean(editorNode)}
        enter="fade"
        className="bg-background absolute inset-x-0 top-[var(--workspace-header-height,0px)] bottom-0 z-30 flex"
      >
        {editorNode ? (
          <PageNodeEditor
            serverId={serverId}
            compositionId={compositionId}
            page={page}
            node={editorNode}
            storyResources={storyResources}
            onChange={onChange}
            onClose={() => state.setEditorNodeId(null)}
          />
        ) : null}
      </Presence>
      <CanvasRemovalDialog
        pendingRemoval={removal.pendingRemoval}
        onDismiss={removal.dismissRemoval}
        onRemoveWithDialogues={removal.removeWithDialogues}
        onRemoveKeepingDialogues={removal.removeKeepingDialogues}
      />
      <CanvasPlacementDialog
        subjectNodeId={state.placementSubject}
        serverId={serverId}
        page={page}
        onChange={onChange}
        onClose={() => state.setPlacementSubject(null)}
      />
      <CanvasInspector
        page={page}
        state={state}
        catalog={catalog}
        storyResources={storyResources}
        nodeIndex={nodeIndex}
        compositionId={compositionId}
        serverId={serverId}
        disabled={disabled}
        onChange={onChange}
        onClose={inspector.closeInspector}
        onLocate={inspector.locateNode}
        onRemove={removal.removeElements}
        onStageStoryResource={onStageStoryResource}
        onExpandObjective={onExpandObjective}
        onReorderObjective={onReorderObjective}
        onOpenNode={onOpenNode}
      />
      <div
        ref={state.canvasRef}
        role="application"
        tabIndex={0}
        data-tour="flow-canvas"
        className="@container relative min-w-0 flex-1 bg-background outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
        aria-label={t("pageCanvas")}
        onCopy={clipboard.onCopy}
        onPaste={clipboard.onPaste}
        onPointerDownCapture={(event) => {
          connection.onPointerDown(event);
          authoredViewportGesture.current = true;
        }}
        onClickCapture={connection.ignoreClickOfDrag}
        onPointerMove={(event) => {
          cursor.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerLeave={() => {
          cursor.current = null;
        }}
        onWheelCapture={() => {
          authoredViewportGesture.current = true;
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || editingFlowText(event.target)) return;
          connection.cancel();
          clearSelection();
        }}
        onKeyDownCapture={() => {
          authoredViewportGesture.current = true;
        }}
      >
        {state.connectionError && !state.selected ? (
          <p
            role="alert"
            className="absolute top-16 left-3 z-10 rounded-xs bg-background p-3 text-sm text-destructive-text"
          >
            {state.connectionError}
          </p>
        ) : null}
        <PageCanvasContext.Provider value={pageContext}>
          <ReactFlow
            {...flowCanvasToolProps(state.tool)}
            autoPanOnNodeFocus={false}
            nodes={canvasNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={flowEvents.onNodesChange}
            onEdgesChange={onEdgesChange}
            connectionDragThreshold={CLICK_SLIP_PX}
            onConnect={connection.connect}
            isValidConnection={connection.isValidConnection}
            onConnectStart={connection.onConnectStart}
            onConnectEnd={connection.onConnectEnd}
            onClickConnectStart={connection.onConnectStart}
            onClickConnectEnd={connection.onClickConnectEnd}
            onDelete={({ nodes: deletedNodes, edges: deletedEdges }) =>
              removal.removeElements(
                new Set(deletedNodes.map((node) => node.id)),
                new Set(deletedEdges.map((edge) => edge.id)),
              )
            }
            onNodeDoubleClick={flowEvents.onNodeDoubleClick}
            onPaneClick={clearSelection}
            onPaneContextMenu={flowEvents.onPaneContextMenu}
            onSelectionChange={flowEvents.onSelectionChange}
            viewport={state.viewport}
            onViewportChange={state.setViewport}
            onMoveEnd={flowEvents.onMoveEnd}
            minZoom={FLOW_BOOK_CANVAS_LIMITS.minZoom}
            maxZoom={FLOW_BOOK_CANVAS_LIMITS.maxZoom}
            nodeExtent={[
              [-FLOW_BOOK_CANVAS_LIMITS.coordinate, -FLOW_BOOK_CANVAS_LIMITS.coordinate],
              [FLOW_BOOK_CANVAS_LIMITS.coordinate, FLOW_BOOK_CANVAS_LIMITS.coordinate],
            ]}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--border)" />
            <FlowCanvasMiniMap
              nodeColor={(node) => flowCategoryColor(canvasNodeSpec((node as PageCanvasNode).data.node).category)}
            />
          </ReactFlow>
        </PageCanvasContext.Provider>
        <FlowCanvasToolDock tool={state.tool} onToolChange={state.setTool} />
        <FlowCanvasAddButton
          label={t("addNode")}
          tourTarget="flow-add-node"
          className="absolute top-[calc(var(--workspace-header-height,0px)+2rem)] right-4 z-10"
          onClick={() => openPicker(null)}
          disabled={atNodeLimit}
        />
      </div>
      <CanvasNodePicker
        open={state.pickerOpen}
        serverId={serverId}
        catalog={catalog}
        extensionRows={extensionRows}
        lockOf={state.lockOf}
        onPick={addNode}
        onClose={closePicker}
      />
    </div>
  );
}
