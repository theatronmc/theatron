"use client";

import { useRef, type DragEvent } from "react";
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Upload } from "lucide-react";
import { validateConversationDraft } from "@apeyron-engineering/shared-types";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { FlowDestinationOption } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import { ConversationActionPicker } from "@/features/studio-flow/components/conversations/conversation-action-picker";
import { FlowCanvasMiniMap, FlowCanvasToolDock } from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import { ConversationGraphNode } from "@/features/studio-flow/components/conversations/editor/nodes/conversation-graph-node";
import { InsertReplyNode, LinearCreateNode, MessageCreateNode } from "./nodes/conversation-create-nodes";
import {
  conversationEdgeOptions,
  type ConversationNodeData,
} from "@/features/studio-flow/components/conversations/editor/conversation-graph-model";
import type { ConversationEditorProps } from "@/features/studio-flow/components/conversations/editor/conversation-editor-props";
import { useConversationControlState } from "@/features/studio-flow/components/conversations/editor/use-conversation-control-state";
import { useConversationEditing } from "@/features/studio-flow/components/conversations/editor/use-conversation-editing";
import { useConversationGraph } from "@/features/studio-flow/components/conversations/editor/use-conversation-graph";
import { useConversationNavigation } from "@/features/studio-flow/components/conversations/editor/use-conversation-navigation";
import { ConversationNodeInspector } from "./conversation-node-inspector";

const nodeTypes = {
  conversation: ConversationGraphNode,
  insertReply: InsertReplyNode,
  messageCreate: MessageCreateNode,
  linearCreate: LinearCreateNode,
};

const EMPTY_DESTINATIONS: FlowDestinationOption[] = [];
const EMPTY_STORY_RESOURCES: StoryAuthoringResource[] = [];

const MINIMAP_KIND_COLORS: Partial<Record<string, string>> = {
  message: "var(--primary)",
  reply: "var(--status-online)",
};

function hasDraggedFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

export function EmbeddedConversationEditor(props: Readonly<ConversationEditorProps>) {
  return (
    <ReactFlowProvider>
      <ConversationEditor {...props} />
    </ReactFlowProvider>
  );
}

export function ConversationEditor({
  serverId,
  conversation: authoredConversation,
  npcName,
  npcHead,
  destinations = EMPTY_DESTINATIONS,
  storyResources = EMPTY_STORY_RESOURCES,
  onRequestStoryResource,
  onChange,
  onImportFile,
}: Readonly<ConversationEditorProps>) {
  const {
    t,
    actions,
    conditions,
    placeholderChips,
    conversation,
    editingId,
    setEditingId,
    selectedId,
    setSelectedId,
    pendingDeleteId,
    setPendingDeleteId,
    pendingActionSourceId,
    setPendingActionSourceId,
    dragDepth,
    setDragDepth,
    reactFlow,
    setReactFlow,
    canvasRef,
    play,
  } = useConversationControlState({
    authoredConversation,
  });

  const {
    addMessageBelowMessage,
    addReply,
    insertReply,
    addMessage,
    addAction,
    openActionPicker,
    requestDeleteNode,
    confirmDeleteNode,
  } = useConversationEditing({
    conversation,
    onChange,
    setSelectedId,
    setEditingId,
    setPendingActionSourceId,
    setPendingDeleteId,
    pendingDeleteId,
  });

  const { nodes, edges } = useConversationGraph({
    conversation,
    selectedId,
    npcName,
    npcHead,
    destinations,
    storyResources,
    t,
    actions,
    conditions,
    addMessageBelowMessage,
    addReply,
    insertReply,
    addMessage,
    openActionPicker,
    requestDeleteNode,
  });

  const { closeEditor, navigate } = useConversationNavigation({
    nodes,
    setSelectedId,
    reactFlow,
    editingId,
    setEditingId,
    selectedId,
    conversation,
  });

  const replyFieldRef = useRef<HTMLTextAreaElement>(null);
  const draftIssues = validateConversationDraft(conversation).issues;
  const editingNode = conversation.nodes.find((node) => node.id === editingId) ?? null;
  const pendingDeleteNode = conversation.nodes.find((node) => node.id === pendingDeleteId) ?? null;
  let deleteTitle = t("deleteReplyTitle");
  if (pendingDeleteNode?.kind === "message") deleteTitle = t("deleteMessageTitle");
  else if (pendingDeleteNode?.kind === "action") deleteTitle = t("deleteActionTitle");
  const isDraggingFile = dragDepth > 0;

  return (
    <div
      ref={canvasRef}
      className="bg-surface relative min-h-0 flex-1 overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
      role="application"
      aria-label={t("canvas")}
      tabIndex={0}
      onDragEnter={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        setDragDepth((current) => current + 1);
      }}
      onDragOver={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        setDragDepth((current) => Math.max(0, current - 1));
      }}
      onDrop={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        setDragDepth(0);
        const file = event.dataTransfer.files[0];
        if (file) void onImportFile(file);
      }}
      onKeyDown={(event) => {
        if (editingId) return;
        if (event.key === "ArrowUp") {
          event.preventDefault();
          if (navigate("up")) play("hover");
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (navigate("down")) play("hover");
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          if (navigate("left")) play("hover");
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          if (navigate("right")) play("hover");
        }
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        onNodeClick={(_event, node) => {
          setSelectedId(node.id);
          setEditingId(node.id);
        }}
        onInit={setReactFlow}
        nodeTypes={nodeTypes}
        defaultEdgeOptions={conversationEdgeOptions}
        connectionLineStyle={{ stroke: "var(--border-strong)", strokeWidth: 1.8 }}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
        className="conversation-flow"
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--border)" />
        <FlowCanvasMiniMap
          nodeColor={(node) => {
            if (node.type !== "conversation") return "transparent";
            const kind = (node.data as unknown as ConversationNodeData).node.kind;
            return MINIMAP_KIND_COLORS[kind] ?? "var(--border-strong)";
          }}
        />
        <FlowCanvasToolDock keyboardHint={t("keyboardHint")} />
      </ReactFlow>

      {draftIssues.length > 0 ? (
        <div className="bg-surface-raised absolute top-4 left-4 z-10 max-w-sm rounded-[28px] px-4 py-3 text-xs text-muted-foreground">
          {t("draftIssues", { count: draftIssues.length })}
        </div>
      ) : null}

      <ConversationActionPicker
        open={Boolean(pendingActionSourceId)}
        onPick={(actionType) => {
          const sourceId = pendingActionSourceId;
          if (!sourceId) return;
          setPendingActionSourceId(null);
          addAction(sourceId.sourceId, actionType, sourceId.branch);
        }}
        onClose={() => setPendingActionSourceId(null)}
      />

      <MotionConfig reducedMotion="user">
        <AnimatePresence>
          {isDraggingFile ? (
            <motion.div
              className="bg-background/80 pointer-events-none absolute inset-0 z-40 grid place-items-center p-6 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <div className="border-primary/60 bg-surface-raised/95 text-foreground flex max-w-sm flex-col items-center rounded-[28px] border border-dashed px-6 py-5 text-center shadow-2xl">
                <Upload className="text-primary size-8" aria-hidden />
                <p className="mt-3 text-base font-semibold">{t("dropTitle")}</p>
                <p className="text-muted-foreground mt-1 text-sm">{t("dropBody")}</p>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </MotionConfig>

      <ConversationNodeInspector
        serverId={serverId}
        conversation={conversation}
        editingNode={editingNode}
        destinations={destinations}
        storyResources={storyResources}
        onRequestStoryResource={onRequestStoryResource}
        onChange={onChange}
        closeEditor={closeEditor}
        replyFieldRef={replyFieldRef}
        t={t}
        actions={actions}
        placeholderChips={placeholderChips}
      />

      <ConfirmDialog
        open={pendingDeleteId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteId(null);
        }}
        title={deleteTitle}
        description={t("deleteDescription")}
        confirmLabel={t("delete")}
        onConfirm={confirmDeleteNode}
      />
    </div>
  );
}
