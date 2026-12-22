"use client";

import GuardedLink from "@/components/navigation/guarded-link";
import {
  npcPlacementMapPath,
  AuthoringPickerDialog,
  type AuthoringPickerItem,
} from "@/features/authoring-kernel/public";
import { npcPlacementSubject, STORY_TEXT_CONTEXT } from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type Viewport,
} from "@xyflow/react";
import { IdCard, MapPinPlus, MapPinned, Puzzle } from "lucide-react";
import {
  FlowCanvasAddButton,
  FlowCanvasMiniMap,
  FlowCanvasToolDock,
  INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX,
  flowCanvasToolProps,
  flowCategoryColor,
  viewportXRevealingNode,
} from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import {
  copyFlowSelection,
  pasteFlowSelection,
  editingFlowText,
  FlowClipboardError,
} from "@/features/studio-flow/components/flow/flow-clipboard";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import {
  FLOW_BOOK_CANVAS_LIMITS,
  orderedQuestObjectives,
  isQuestObjectiveNode,
  smartObjectiveType,
  flowPageNodeSpec,
  extensionEntryNodeConfigFromCatalogItem,
  extensionEntryNodeSpec,
  triggerPlayerAttribution,
  validateCompositionPage,
  nodeFamily,
  applyPageNodeCommands,
  createConversationId,
  createEmptyConversation,
  newNpcPage,
  npcTrigger,
  type FlowPageBody,
  type FlowPageNode,
  type FlowPageNodeSpec,
  globalGameplayEventDescriptor,
} from "@apeyron-engineering/shared-types";
import { lockedPickerFields } from "@/features/studio-flow/hooks/use-flow-node-lock";
import { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import { ExtensionNodeFields } from "@/features/studio-flow/components/flow/extension-node-fields";
import { releaseWiredInput } from "@/features/studio-flow/components/flow/flow-extension-editing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  flowNodePickerGroupOrder,
  flowNodePickerGroup,
  flowNodePresentation,
  insertUnlinkedFlowNode,
  creatableFlowPageNodeSpecs,
  flowContentAt,
  freeFlowContentOrigin,
} from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { FlowQuestRewardFields } from "@/features/studio-flow/components/flow/flow-quest-reward-fields";
import { flowCanvasTargetPort } from "@/features/studio-flow/components/flow/flow-canvas-ports";
import { QuestSidebarFormatFields } from "@/features/studio-flow/components/flow/quest-sidebar-format-fields";
import { FlowObjectiveFields } from "@/features/studio-flow/components/flow/flow-objective-fields";
import { objectiveProgressReferenceProps } from "@/features/studio-flow/components/flow/objective-progress-reference";
import { FlowConditionFields } from "@/features/studio-flow/components/flow/flow-condition-fields";
import { FlowNodeReferenceInputControl } from "@/features/studio-flow/components/flow/flow-node-reference-input";
import {
  GlobalEventFields,
  isGlobalGameplayEventNode,
} from "@/features/studio-flow/components/flow/global-event-fields";
import { FlowActionFields } from "@/features/studio-flow/components/flow/flow-action-fields";
import { flowOwnerKeys } from "@/features/studio-flow/components/flow/flow-inspector-presentation";
import { NpcTriggerFields } from "@/features/studio-flow/components/flow/npc-trigger-fields";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import { FlowVariableFields } from "@/features/studio-flow/components/flow/flow-variable-fields";
import { NodeConfigurationForm } from "@/features/studio-flow/components/flow/node-configuration-form";
import { NpcPlacementForm } from "@/features/studio-flow/components/flow/npc-placement-form";
import { NpcNodePanel, PlacementNodePanel } from "@/features/studio-flow/components/flow/npc-node-panels";
import { PageNodeEditor, hasPageNodeEditor } from "@/features/studio-flow/components/flow/page-node-editors";
import { ConversationOpenerFields } from "@/features/studio-flow/components/flow/conversation-opener-fields";
import { dialoguesOrphanedBy } from "@/features/studio-flow/components/flow/page-dialogues";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DestructiveConfirmButton } from "@/components/ui/destructive-confirm-button";
import { InspectorPanel } from "@/components/ui/inspector-panel";
import { cn } from "@/components/ui/utils";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { InspectorReveal } from "@/features/studio-flow/components/flow/inspector-reveal";
import { FlowWaitEdge } from "@/features/studio-flow/components/flow/flow-wait-edge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QuestObjectiveSequenceFields } from "@/features/studio-flow/components/flow/quest-objective-sequence-fields";
import { PageNode } from "@/features/studio-flow/components/flow/canvas/page-node";
import { NpcCardNode, PlacementCardNode } from "./npc-placement-nodes";
import {
  type FlowPageCanvasProps,
  canvasNodeSpec,
  clampCoordinate,
  toReactNodes,
  TOUR_ZOOM,
  NODE_CARD_WIDTH_PX,
  type PageCanvasNode,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { PageCanvasContext } from "@/features/studio-flow/components/flow/canvas/page-canvas-context";
import { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";
import { usePageCanvasEdges } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-edges";
import { usePageCanvasSynchronization } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-synchronization";

const nodeTypes = { page: PageNode, npc: NpcCardNode, placement: PlacementCardNode };
const edgeTypes = { wait: FlowWaitEdge };

export function FlowPageCanvas(props: FlowPageCanvasProps) {
  return (
    <ReactFlowProvider>
      <PageCanvas {...props} />
    </ReactFlowProvider>
  );
}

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
}: FlowPageCanvasProps) {
  const {
    t,
    referenceT,
    nodesT,
    kindLabel,
    pickerHint,
    restoreHistory,
    allPages,
    canvasRef,
    lastFocused,
    nodesInitialized,
    authoredViewportGesture,
    nodes,
    setNodes,
    onNodesChange,
    displayNodes,
    viewport,
    setViewport,
    selectedId,
    setSelectedId,
    placementSubject,
    setPlacementSubject,
    editorNodeId,
    setEditorNodeId,
    npcSheetHref,
    openDedicatedEditor,
    tool,
    setTool,
    cursor,
    screenToFlowPosition,
    getNodesBounds,
    pastedSelection,
    pickerOpen,
    setPickerOpen,
    pickerPosition,
    setPickerPosition,
    lockOf,
    connectionError,
    setConnectionError,
    selected,
    parentQuest,
    siblings,
    selectedSpec,
    selectedExtension,
    eventValues,
    playerAvailability,
    eventReferences,
    selectedGateHasInput,
    selectedGateHasCondition,
    selectedGateHasExecution,
    selectedPresentation,
    SelectedIcon,
    completionReferenceInput,
    referenceInputs,
    objectiveProgress,
  } = usePageCanvasState({
    page,
    savedPage,
    isDirty,
    onChange,
    referencePages,
    serverId,
  });

  const extensionT = useTranslations("FlowExtensionNodes");
  const catalog = useFlowPageExtensionCatalog(serverId, pickerOpen || Boolean(selectedExtension));
  const pageTriggers = page.nodes.map(triggerPlayerAttribution).filter((attribution) => attribution !== undefined);
  const playerNotGuaranteed = pageTriggers.length > 0 && !pageTriggers.includes("required");
  const extensionRows: AuthoringPickerItem<FlowPageNodeSpec | null>[] = (catalog.data ?? []).flatMap((item) => {
    // The curated Flow specs supply the Theatron rows. Keep catalog entries for existing node settings.
    if (item.origin !== "local") return [];
    const spec = extensionEntryNodeSpec({ ...extensionEntryNodeConfigFromCatalogItem(item) });
    if (!spec) return [];
    const disabled = item.requiresPlayerEvent && playerNotGuaranteed;
    return [
      {
        id: `extension:${item.entryId}`,
        label: item.label,
        hint: disabled ? extensionT("requiresPlayer") : item.description,
        disabled,
        disabledReason: disabled ? extensionT("requiresPlayer") : undefined,
        searchTerms: [item.extensionId, item.entryId],
        group: extensionT("fromExtension", { extension: item.extensionId }),
        value: spec,
        icon: Puzzle,
        badge: extensionT("local"),
      },
    ];
  });
  for (const local of catalog.unavailable) {
    const reason = local.reason ? extensionT("unavailableReason", { reason: local.reason }) : extensionT("unavailable");
    extensionRows.push({
      id: `unavailable:${local.id}`,
      label: local.id,
      hint: reason,
      disabledReason: reason,
      group: extensionT("fromExtension", { extension: local.id }),
      value: null,
      icon: Puzzle,
      badge: extensionT("local"),
      disabled: true,
    });
  }

  const { projectedEdges, edges, setEdges, onEdgesChange, canvasContext } = usePageCanvasEdges({
    page,
    onChange,
    serverId,
  });

  usePageCanvasSynchronization({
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
  });

  const seedLabel = (spec: FlowPageNodeSpec): unknown => {
    const given = spec.defaultConfig.label;
    if (typeof given !== "string") return given;
    if (spec.type === "quest") return t("newQuest");
    if (spec.type === "objective.generic") return t("newObjective");
    return given === spec.label ? kindLabel(spec.type, spec.label) : given;
  };
  const addNode = (spec: FlowPageNodeSpec) => {
    if (page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes) return;
    const spot =
      pickerPosition ??
      freeFlowContentOrigin(
        page.nodes,
        selected ? selected.x + 320 : (100 - viewport.x) / viewport.zoom,
        selected ? selected.y : (100 - viewport.y) / viewport.zoom,
      );
    const node: FlowPageNode = {
      id: crypto.randomUUID(),
      nodeType: spec.type,
      config: {
        ...structuredClone(spec.defaultConfig),
        ...("label" in spec.defaultConfig ? { label: seedLabel(spec) } : {}),
      },
      x: clampCoordinate(spot.x),
      y: clampCoordinate(spot.y),
    };
    if (spec.type === "quest")
      node.config = {
        ...node.config,
        questKey: `quest:${node.id}`,
        publicAlias: `quest_${node.id.replaceAll("-", "")}`,
      };
    if (isQuestObjectiveNode(spec.type))
      node.config = {
        ...node.config,
        key: `objective:${node.id}`,
        publicAlias: `objective_${node.id.replaceAll("-", "")}`,
      };
    if (spec.type === "action.quest-reward-item" || spec.type === "action.quest-reward-experience")
      node.config = { ...node.config, key: `reward:${node.id}` };
    const characters = page.nodes.filter((entry) => entry.nodeType === "npc");
    const subject = npcTrigger(spec.type)
      ? selected?.nodeType === "npc"
        ? selected
        : characters.length === 1
          ? characters[0]
          : undefined
      : undefined;
    if (npcTrigger(spec.type) && !subject) {
      setConnectionError(t("selectNpcForTrigger"));
      setPickerPosition(null);
      setPickerOpen(false);
      return;
    }
    const added =
      spec.type === "npc"
        ? npcTemplateAt(node.x, node.y)
        : spec.type === "action.conversation"
          ? withDialogue(node)
          : subject
            ? {
                nodes: [node],
                edges: [
                  {
                    id: crypto.randomUUID(),
                    source: subject.id,
                    sourcePort: "npc",
                    target: node.id,
                    targetPort: "npc",
                  },
                ],
              }
            : undefined;
    const next = added
      ? { ...page, nodes: [...page.nodes, ...added.nodes], edges: [...page.edges, ...added.edges] }
      : { ...page, ...insertUnlinkedFlowNode(page.nodes, page.edges, node) };
    const focus = added?.nodes[0] ?? node;
    if (next.nodes.length <= FLOW_BOOK_CANVAS_LIMITS.nodes && onChange(next)) {
      setSelectedId(focus.id);
      setNodes((current) => [
        ...current.map((candidate) => ({ ...candidate, selected: false })),
        ...toReactNodes(added?.nodes ?? [node]).map((entry) => ({ ...entry, selected: entry.id === focus.id })),
      ]);
    }
    setPickerPosition(null);
    setPickerOpen(false);
  };

  const npcTemplateAt = (x: number, y: number): Pick<FlowPageBody, "nodes" | "edges"> => {
    const content = newNpcPage({
      label: t("newNpc"),
      key: `npc:${crypto.randomUUID()}`,
      newId: () => crypto.randomUUID(),
    });
    const shaped = flowContentAt(content.nodes, 0, 0);
    const origin = freeFlowContentOrigin(page.nodes, x, y, shaped);
    return {
      nodes: shaped.map((entry) => ({
        ...entry,
        x: clampCoordinate(entry.x + origin.x),
        y: clampCoordinate(entry.y + origin.y),
      })),
      edges: content.edges as FlowPageBody["edges"],
    };
  };

  const withDialogue = (opener: FlowPageNode): Pick<FlowPageBody, "nodes" | "edges"> => {
    const conversationId = createConversationId();
    const characters = page.nodes.filter((entry) => entry.nodeType === "npc");
    const speaker =
      characters.length === 1
        ? String(
            (characters[0].config.definition as { name?: unknown } | undefined)?.name ??
              characters[0].config.label ??
              "",
          )
        : "";
    const title = speaker ? t("dialogueNamed", { speaker }) : t("newDialogue");
    return {
      nodes: [
        {
          ...opener,
          config: { ...opener.config, label: kindLabel("action.conversation", "Open dialogue"), conversationId },
        },
        {
          id: crypto.randomUUID(),
          nodeType: "dialogue",
          x: opener.x,
          y: opener.y,
          config: { label: title, conversation: createEmptyConversation(conversationId, title) },
        },
      ],
      edges: [],
    };
  };

  const connectionPage = (connection: Connection | Edge) => {
    const targetPort = flowCanvasTargetPort(
      page,
      connection.source,
      connection.sourceHandle ?? "",
      connection.target,
      connection.targetHandle ?? "",
    );
    const released = releaseWiredInput(page, connection.target, targetPort);
    return {
      ...released,
      edges: [
        ...page.edges,
        {
          id: crypto.randomUUID(),
          source: connection.source,
          sourcePort: connection.sourceHandle ?? "",
          target: connection.target,
          targetPort,
        },
      ],
    };
  };
  const connect = (connection: Connection) => {
    const next = connectionPage(connection);
    const issue = validateCompositionPage(next)[0];
    if (issue) {
      setConnectionError(issue.message);
      return;
    }
    setConnectionError(null);
    onChange(next);
  };
  const clearSelection = () => {
    setSelectedId("");
    setNodes((current) => current.map((node) => ({ ...node, selected: false })));
  };
  // Restore the pre-tour viewport without writing either zoom change into the page.
  const viewportBeforeTour = useRef<Viewport | null>(null);
  // The zoom starts from the viewport and the nodes as they are when the tour begins, and a change
  // to either must not restart it, so the start reads them as an effect event.
  const zoomForTour = useEffectEvent(() => {
    const canvas = canvasRef.current;
    if (!canvas || viewportBeforeTour.current) return;
    authoredViewportGesture.current = false;
    clearSelection();
    viewportBeforeTour.current = viewport;
    const zoom = Math.min(Math.max(viewport.zoom, TOUR_ZOOM), FLOW_BOOK_CANVAS_LIMITS.maxZoom);
    const bounds = getNodesBounds(nodes);
    setViewport({
      zoom,
      x: clampCoordinate(canvas.clientWidth / 2 - (bounds.x + bounds.width / 2) * zoom),
      y: clampCoordinate(canvas.clientHeight / 2 - (bounds.y + bounds.height / 2) * zoom),
    });
  });
  useEffect(() => {
    if (tourZoom) {
      zoomForTour();
      return;
    }
    if (viewportBeforeTour.current) setViewport(viewportBeforeTour.current);
    viewportBeforeTour.current = null;
  }, [tourZoom, setViewport]);
  const [pendingRemoval, setPendingRemoval] = useState<{
    nodeIds: Set<string>;
    edgeIds: Set<string>;
    dialogues: FlowPageNode[];
  } | null>(null);
  const removalSettled = useRef(false);
  const removeElements = (nodeIds: Set<string>, edgeIds = new Set<string>()) => {
    const dialogues = dialoguesOrphanedBy(page, allPages, nodeIds);
    if (!dialogues.length) return commitRemoval(nodeIds, edgeIds);
    removalSettled.current = false;
    setPendingRemoval({ nodeIds, edgeIds, dialogues });
  };
  const commitRemoval = (nodeIds: Set<string>, edgeIds: Set<string>) => {
    const remaining = page.nodes.filter((node) => !nodeIds.has(node.id));
    const accepted = onChange({
      ...page,
      nodes: remaining,
      edges: page.edges.filter(
        (edge) => !edgeIds.has(edge.id) && !nodeIds.has(edge.source) && !nodeIds.has(edge.target),
      ),
    });
    if (accepted && nodeIds.has(selectedId)) clearSelection();
    if (!accepted) {
      setNodes(toReactNodes(page.nodes));
      setEdges(projectedEdges);
    }
  };

  const editorNode = page.nodes.find((node) => node.id === editorNodeId);

  return (
    <div
      className="relative flex min-h-96 min-w-0 flex-1 overflow-hidden bg-background"
      role="presentation"
      inert={disabled || undefined}
      onKeyDown={(event) => {
        if (disabled || editingFlowText(event.target) || event.altKey || !(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (key !== "z" && !(event.ctrlKey && key === "y")) return;
        event.preventDefault();
        event.stopPropagation();
        restoreHistory(key === "y" || event.shiftKey ? "redo" : "undo");
      }}
    >
      {/* Keep the canvas mounted so the viewport and selection survive the editor overlay. */}
      <Presence show={Boolean(editorNode)} enter="fade" className="bg-background absolute inset-0 z-30 flex">
        {editorNode ? (
          <PageNodeEditor
            serverId={serverId}
            compositionId={compositionId}
            page={page}
            node={editorNode}
            storyResources={storyResources}
            onChange={onChange}
            onClose={() => setEditorNodeId(null)}
          />
        ) : null}
      </Presence>
      <ConfirmDialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => {
          if (open) return;
          if (!removalSettled.current) {
            setNodes(toReactNodes(page.nodes));
            setEdges(projectedEdges);
          }
          setPendingRemoval(null);
        }}
        title={
          pendingRemoval?.dialogues.length === 1
            ? t("alsoDeleteOne", { name: String(pendingRemoval.dialogues[0].config.label ?? t("dialogue")) })
            : t("alsoDeleteMany")
        }
        description={t("alsoDeleteDescription", { opener: kindLabel("action.conversation", "Open dialogue") })}
        confirmLabel={t("deleteDialogueToo")}
        onConfirm={() => {
          if (!pendingRemoval) return;
          removalSettled.current = true;
          commitRemoval(
            new Set([...pendingRemoval.nodeIds, ...pendingRemoval.dialogues.map((node) => node.id)]),
            pendingRemoval.edgeIds,
          );
        }}
        alternateAction={{
          label: t("keepDialogue"),
          onClick: () => {
            if (!pendingRemoval) return;
            removalSettled.current = true;
            commitRemoval(pendingRemoval.nodeIds, pendingRemoval.edgeIds);
          },
        }}
      />
      <Dialog
        open={placementSubject !== null}
        onOpenChange={(open) => {
          if (!open) setPlacementSubject(null);
        }}
      >
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("newPlacement")}</DialogTitle>
          </DialogHeader>
          {placementSubject ? (
            <NpcPlacementForm
              serverId={serverId}
              page={page}
              subjectNodeId={placementSubject}
              onCancel={() => setPlacementSubject(null)}
              onApply={(commands) => {
                const accepted = onChange(applyPageNodeCommands(page, commands) as FlowPageBody);
                if (accepted) setPlacementSubject(null);
                return accepted;
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <InspectorReveal
        open={Boolean(selected && selectedPresentation)}
        contentKey={selected?.id}
        className="absolute inset-y-0 right-0 z-20 md:relative md:order-2"
      >
        {selected && selectedPresentation ? (
          <InspectorPanel
            as="aside"
            aria-label={t("nodeSettings")}
            className="h-full w-full"
            icon={SelectedIcon}
            iconClassName={cn(selectedPresentation.iconClass, "rounded-xs")}
            overline={selectedSpec ? kindLabel(selectedSpec.type, selectedSpec.label) : t("node")}
            title={
              selected.nodeType !== "npc" &&
              (flowPageNodeSpec(selected.nodeType) || typeof selected.config.label === "string") ? (
                <Input
                  aria-label={t("nodeName")}
                  maxLength={160}
                  value={String(selected.config.label ?? "")}
                  onInput={(event) => {
                    const label = event.currentTarget.value;
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id ? { ...node, config: { ...node.config, label } } : node,
                      ),
                    });
                  }}
                  className="h-8 border-0 bg-transparent px-0 text-base font-semibold shadow-none focus-visible:ring-0"
                />
              ) : undefined
            }
            onClose={clearSelection}
            closeLabel={t("closeNodeSettings")}
            destructiveFullWidth
            destructive={
              <DestructiveConfirmButton
                variant="destructive"
                className="w-full bg-destructive-text hover:bg-destructive-text/90"
                label={t("deleteNodeButton")}
                title={t("deleteNodeTitle", {
                  name:
                    String(selected.config.label ?? "") ||
                    (selectedSpec ? kindLabel(selectedSpec.type, selectedSpec.label) : t("node")),
                })}
                consequences={[t("deleteNodeConsequenceEdges")]}
                onConfirm={() => removeElements(new Set([selected.id]))}
                testId="flow-node-delete"
              />
            }
          >
            <div className="space-y-5">
              {selected.nodeType === "npc" ? (
                <NpcNodePanel
                  key={selected.id}
                  page={page}
                  node={selected}
                  onChange={onChange}
                  patrolMapHref={(() => {
                    const standing = page.nodes.find(
                      (node) => node.nodeType === "placement" && npcPlacementSubject(page, node.id)?.id === selected.id,
                    );
                    return serverId && standing ? npcPlacementMapPath(serverId, page.pageId, standing) : undefined;
                  })()}
                />
              ) : null}
              {selected.nodeType === "placement" ? (
                <PlacementNodePanel
                  key={selected.id}
                  serverId={serverId}
                  page={page}
                  node={selected}
                  onChange={onChange}
                />
              ) : null}
              {selected.nodeType === "npc" ? (
                <div className="flex flex-col gap-2">
                  {serverId ? (
                    <Button asChild variant="secondary" className="w-full">
                      <GuardedLink href={npcSheetHref(selected)}>
                        <IdCard aria-hidden />
                        {t("openNpcSheet")}
                      </GuardedLink>
                    </Button>
                  ) : null}
                  <Button variant="secondary" className="w-full" onClick={() => setPlacementSubject(selected.id)}>
                    <MapPinPlus aria-hidden />
                    {t("addPlacement")}
                  </Button>
                </div>
              ) : null}
              {serverId && selected.nodeType === "placement" ? (
                <Button asChild variant="secondary" className="w-full">
                  <GuardedLink href={npcPlacementMapPath(serverId, page.pageId, selected)}>
                    <MapPinned aria-hidden />
                    {t("openOnMap")}
                  </GuardedLink>
                </Button>
              ) : null}
              {serverId && selectedExtension ? (
                <ExtensionNodeFields
                  key={selected.id}
                  serverId={serverId}
                  page={page}
                  node={selected}
                  item={catalog.data?.find(
                    (item) =>
                      item.entryId === selectedExtension.entryId && item.extensionId === selectedExtension.extensionId,
                  )}
                  pending={catalog.isPending}
                  failed={catalog.isError}
                  retry={() => void catalog.refetch()}
                  disabled={Boolean(disabled)}
                  onChange={onChange}
                />
              ) : null}
              {selected.nodeType === "action.conversation" ? (
                <ConversationOpenerFields page={page} node={selected} onChange={onChange} onEdit={setEditorNodeId} />
              ) : null}
              {hasPageNodeEditor(selected) ? (
                <Button variant="outline" onClick={() => setEditorNodeId(selected.id)}>
                  {selected.nodeType === "dialogue" ? t("openDialogue") : t("editPopulation")}
                </Button>
              ) : null}
              {npcTrigger(selected.nodeType) ? (
                <FlowNodeLockGate nodeType={selected.nodeType}>
                  <NpcTriggerFields
                    trigger={npcTrigger(selected.nodeType)!}
                    config={selected.config}
                    onChange={(config) =>
                      onChange({
                        ...page,
                        nodes: page.nodes.map((node) => (node.id === selected.id ? { ...node, config } : node)),
                      })
                    }
                  />
                </FlowNodeLockGate>
              ) : null}
              {!flowPageNodeSpec(selected.nodeType) &&
              !npcTrigger(selected.nodeType) &&
              selected.nodeType !== "npc" &&
              selected.nodeType !== "placement" &&
              nodeFamily(selected.nodeType) ? (
                <NodeConfigurationForm
                  key={`${selected.id}:${JSON.stringify(selected.config)}`}
                  node={selected}
                  onApply={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) => (node.id === selected.id ? { ...node, config } : node)),
                    })
                  }
                />
              ) : null}
              {["condition.all", "condition.any", "condition.not"].includes(selected.nodeType) ? (
                <p className="text-sm">
                  {t("connectedConditions", { count: page.edges.filter((edge) => edge.target === selected.id).length })}
                </p>
              ) : null}
              {completionReferenceInput ? (
                <div data-completion-reference-control="true" className="space-y-2">
                  <p className="text-primary text-xs font-semibold">
                    {kindLabel("event.quest-completed", "Quest completed")}
                  </p>
                  <FlowNodeReferenceInputControl
                    input={completionReferenceInput}
                    nodeId={selected.id}
                    value={selected.config[completionReferenceInput.configKey]}
                    nodeIndex={nodeIndex}
                    onOpen={(pageId, nodeId) => onOpenNode?.(pageId, nodeId)}
                    onChange={(value) =>
                      onChange({
                        ...page,
                        nodes: page.nodes.map((node) =>
                          node.id === selected.id
                            ? { ...node, config: { ...node.config, [completionReferenceInput.configKey]: value } }
                            : node,
                        ),
                      })
                    }
                  />
                </div>
              ) : null}
              {referenceInputs.map((input) => (
                <FlowNodeReferenceInputControl
                  key={`${selected.id}:${input.configKey}`}
                  input={input}
                  nodeId={selected.id}
                  value={selected.config[input.configKey]}
                  nodeIndex={nodeIndex}
                  {...objectiveProgressReferenceProps(input, objectiveProgress, storyResources, referenceT)}
                  onChange={(value) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id
                          ? {
                              ...node,
                              config: {
                                ...node.config,
                                [input.configKey]: value,
                                ...(input.configKey === "questRef" &&
                                isQuestObjectiveNode(node.nodeType) &&
                                value !== node.config.questRef
                                  ? {
                                      order:
                                        Math.max(
                                          -1,
                                          ...orderedQuestObjectives(allPages, String(value)).map((entry) =>
                                            Number(entry.config.order),
                                          ),
                                        ) + 1,
                                    }
                                  : {}),
                              },
                            }
                          : node,
                      ),
                    })
                  }
                />
              ))}
              {selectedSpec?.variableAccess === "mutation" ? (
                <FlowVariableFields
                  key={`mutation:${selected.id}`}
                  onStage={onStageStoryResource}
                  eventValues={eventValues}
                  config={selected.config}
                  resources={storyResources}
                  onChange={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id ? { ...node, config: { ...config, label: node.config.label } } : node,
                      ),
                    })
                  }
                />
              ) : null}
              {isGlobalGameplayEventNode(selected.nodeType) ? (
                <GlobalEventFields
                  nodeType={selected.nodeType}
                  config={selected.config}
                  resources={storyResources}
                  pages={[...referencePages.filter((entry) => entry.pageId !== page.pageId), page]}
                  compositionId={compositionId}
                  serverId={serverId}
                  onChange={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id ? { ...node, config: { ...config, label: node.config.label } } : node,
                      ),
                    })
                  }
                />
              ) : null}
              {selected.nodeType.startsWith("action.") ? (
                <FlowActionFields
                  key={selected.id}
                  compositionId={compositionId}
                  serverId={serverId}
                  storyResources={storyResources}
                  eventValues={eventValues}
                  contextKeys={flowOwnerKeys(page, selected.id)}
                  playerAvailability={playerAvailability}
                  nodeType={selected.nodeType}
                  config={selected.config}
                  eventReferences={eventReferences}
                  onChange={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id ? { ...node, config: { ...config, label: node.config.label } } : node,
                      ),
                    })
                  }
                />
              ) : null}
              {selected.nodeType === "action.quest-reward-item" ||
              selected.nodeType === "action.quest-reward-experience" ? (
                <FlowQuestRewardFields
                  node={selected}
                  serverId={serverId}
                  onChange={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) => (node.id === selected.id ? { ...node, config } : node)),
                    })
                  }
                />
              ) : null}
              {isQuestObjectiveNode(selected.nodeType) ? (
                <FlowObjectiveFields
                  key={selected.id}
                  sequential={parentQuest?.config.objectiveMode === "sequential"}
                  position={siblings.findIndex((node) => node.id === selected.id)}
                  objectiveCount={siblings.length}
                  onReorder={(position) => {
                    void onReorderObjective?.(selected.id, position);
                  }}
                  onStage={onStageStoryResource}
                  node={selected}
                  resources={storyResources}
                  compositionId={compositionId}
                  serverId={serverId}
                  onChange={(config) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) => (node.id === selected.id ? { ...node, config } : node)),
                    })
                  }
                  onExpand={
                    smartObjectiveType(selected.nodeType) && onExpandObjective
                      ? () => onExpandObjective(selected.id)
                      : undefined
                  }
                />
              ) : null}
              {selected.nodeType === "quest" ? (
                <div className="space-y-3">
                  {(
                    [
                      ["title", t("questTitle"), 128],
                      ["completionDisplay", t("completionText"), 256],
                    ] as const
                  ).map(([field, label, maxLength]) => (
                    <label key={field} className="grid gap-1 text-xs font-medium">
                      {label}
                      <StoryTextField
                        context={STORY_TEXT_CONTEXT["quest-title"]}
                        aria-label={label}
                        maxLength={maxLength}
                        value={String(selected.config[field] ?? "")}
                        onInput={(event) => {
                          const value = event.currentTarget.value;
                          onChange({
                            ...page,
                            nodes: page.nodes.map((node) =>
                              node.id === selected.id
                                ? {
                                    ...node,
                                    config: {
                                      ...node.config,
                                      [field]: value,
                                      ...(field === "title" ? { label: value.trim() || t("newQuest") } : {}),
                                    },
                                  }
                                : node,
                            ),
                          });
                        }}
                      />
                    </label>
                  ))}
                  <QuestObjectiveSequenceFields
                    quest={selected}
                    pages={allPages}
                    onOpen={onOpenNode}
                    onReorder={onReorderObjective}
                    onModeChange={(objectiveMode) =>
                      onChange({
                        ...page,
                        nodes: page.nodes.map((node) =>
                          node.id === selected.id ? { ...node, config: { ...node.config, objectiveMode } } : node,
                        ),
                      })
                    }
                  />
                  <QuestSidebarFormatFields
                    title={String(selected.config.title ?? "")}
                    value={selected.config.sidebarFormat}
                    onChange={(sidebarFormat) => {
                      const config = { ...selected.config };
                      if (sidebarFormat) config.sidebarFormat = sidebarFormat;
                      else delete config.sidebarFormat;
                      onChange({
                        ...page,
                        nodes: page.nodes.map((node) => (node.id === selected.id ? { ...node, config } : node)),
                      });
                    }}
                  />
                </div>
              ) : null}
              {selected.nodeType === "condition.gate" && !selectedGateHasInput ? (
                <div role="status" className="rounded-xs border border-dashed border-border bg-muted/30 p-4">
                  <p className="text-sm font-semibold">{t("connectInput")}</p>
                </div>
              ) : null}
              {selected.nodeType === "condition.gate" && selectedGateHasCondition ? (
                <p className="text-xs text-muted-foreground">
                  {selectedGateHasExecution ? t("conditionPicksBranch") : t("conditionPicksBranchAndConnect")}
                </p>
              ) : null}
              {selected.nodeType === "condition.gate" && selectedGateHasInput && !selectedGateHasCondition ? (
                <FlowConditionFields
                  key={selected.id}
                  value={(selected.config.condition as StoryCondition | undefined) ?? undefined}
                  resources={storyResources}
                  onStageResource={onStageStoryResource}
                  onChange={(condition) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id
                          ? { ...node, config: { ...node.config, condition: condition ?? null } }
                          : node,
                      ),
                    })
                  }
                />
              ) : null}
              {selected.nodeType === "condition.comparison" ? (
                <FlowConditionFields
                  key={selected.id}
                  value={(selected.config.condition as StoryCondition | undefined) ?? undefined}
                  resources={storyResources}
                  onStageResource={onStageStoryResource}
                  onChange={(condition) =>
                    onChange({
                      ...page,
                      nodes: page.nodes.map((node) =>
                        node.id === selected.id
                          ? { ...node, config: { ...node.config, condition: condition ?? null } }
                          : node,
                      ),
                    })
                  }
                />
              ) : null}
              {connectionError ? (
                <p role="alert" className="text-destructive-text text-xs">
                  {connectionError}
                </p>
              ) : null}
            </div>
          </InspectorPanel>
        ) : null}
      </InspectorReveal>
      <div
        ref={canvasRef}
        role="application"
        tabIndex={0}
        data-tour="flow-canvas"
        className="relative min-w-0 flex-1 bg-surface outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60"
        aria-label={t("pageCanvas")}
        onCopy={(event) => {
          if (disabled || editingFlowText(event.target) || !compositionId) return;
          const ids = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
          if (!ids.size) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", copyFlowSelection(page, ids, compositionId));
        }}
        onPaste={(event) => {
          if (disabled || editingFlowText(event.target) || !compositionId) return;
          try {
            const bounds = event.currentTarget.getBoundingClientRect();
            const position = screenToFlowPosition(
              cursor.current ?? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
            );
            const next = pasteFlowSelection(event.clipboardData.getData("text/plain"), page, compositionId, position);
            if (!next) return;
            event.preventDefault();
            if (onChange(next)) {
              const previous = new Set(page.nodes.map((node) => node.id));
              const previousEdges = new Set(page.edges.map((edge) => edge.id));
              pastedSelection.current = {
                nodes: new Set(next.nodes.filter((node) => !previous.has(node.id)).map((node) => node.id)),
                edges: new Set(next.edges.filter((edge) => !previousEdges.has(edge.id)).map((edge) => edge.id)),
              };
              setNodes(toReactNodes(next.nodes).map((node) => ({ ...node, selected: !previous.has(node.id) })));
              setConnectionError(null);
            }
          } catch (error) {
            event.preventDefault();
            setConnectionError(
              error instanceof FlowClipboardError && error.reason !== "graph"
                ? t(`pasteErrors.${error.reason}`)
                : error instanceof Error
                  ? error.message
                  : t("pasteFailed"),
            );
          }
        }}
        onPointerDownCapture={() => {
          authoredViewportGesture.current = true;
        }}
        onPointerMove={(event) => {
          cursor.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerLeave={() => {
          cursor.current = null;
        }}
        onWheelCapture={() => {
          authoredViewportGesture.current = true;
        }}
        onKeyDownCapture={() => {
          authoredViewportGesture.current = true;
        }}
      >
        {connectionError && !selected ? (
          <p
            role="alert"
            className="absolute top-16 left-3 z-10 rounded-xs bg-background p-3 text-sm text-destructive-text"
          >
            {connectionError}
          </p>
        ) : null}
        <PageCanvasContext.Provider value={canvasContext}>
          <ReactFlow
            {...flowCanvasToolProps(tool)}
            autoPanOnNodeFocus={false}
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={(changes) => {
              onNodesChange(changes);
              const positions = new Map<string, { x: number; y: number }>();
              for (const change of changes) {
                if (change.type === "position" && !change.dragging && change.position) {
                  positions.set(change.id, change.position);
                }
              }
              const nextNodes = page.nodes.map((node) => {
                const position = positions.get(node.id);
                return position ? { ...node, x: clampCoordinate(position.x), y: clampCoordinate(position.y) } : node;
              });
              if (nextNodes.some((node, index) => node.x !== page.nodes[index]?.x || node.y !== page.nodes[index]?.y)) {
                onChange({ ...page, nodes: nextNodes });
              }
            }}
            onEdgesChange={onEdgesChange}
            onConnect={connect}
            isValidConnection={(connection) => validateCompositionPage(connectionPage(connection)).length === 0}
            onDelete={({ nodes: deletedNodes, edges: deletedEdges }) =>
              removeElements(new Set(deletedNodes.map((node) => node.id)), new Set(deletedEdges.map((edge) => edge.id)))
            }
            onNodeDoubleClick={(_event, node) => {
              const target = page.nodes.find((entry) => entry.id === node.id);
              if (target && openDedicatedEditor(target)) return;
              setSelectedId(node.id);
              setNodes((current) => current.map((entry) => ({ ...entry, selected: entry.id === node.id })));
            }}
            onPaneClick={clearSelection}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              if (disabled || page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes) return;
              const pane = event.currentTarget as HTMLElement;
              const bounds = pane.getBoundingClientRect();
              setPickerPosition({
                x: (event.clientX - bounds.left - viewport.x) / viewport.zoom,
                y: (event.clientY - bounds.top - viewport.y) / viewport.zoom,
              });
              setPickerOpen(true);
            }}
            onSelectionChange={({ nodes: selectedNodes }) => {
              const nextId = selectedNodes.length === 1 ? selectedNodes[0].id : "";
              setSelectedId(nextId);
              if (!nextId || window.innerWidth < INSPECTOR_SHRINKS_CANVAS_MIN_WIDTH_PX) return;
              const target = page.nodes.find((node) => node.id === nextId);
              if (!target) return;
              // Wait for the docked inspector to finish resizing before reading canvas width.
              requestAnimationFrame(() => {
                const canvasWidth = canvasRef.current?.clientWidth;
                if (!canvasWidth) return;
                setViewport((current) => {
                  const x = viewportXRevealingNode({
                    viewport: current,
                    nodeX: target.x,
                    nodeWidth: NODE_CARD_WIDTH_PX,
                    canvasWidth,
                  });
                  if (x === null) return current;
                  authoredViewportGesture.current = false;
                  return { ...current, x: clampCoordinate(x) };
                });
              });
            }}
            viewport={viewport}
            onViewportChange={setViewport}
            onMoveEnd={(_, next) => {
              if (!authoredViewportGesture.current) return;
              authoredViewportGesture.current = false;
              const bounded = { ...next, x: clampCoordinate(next.x), y: clampCoordinate(next.y) };
              if (JSON.stringify(bounded) !== JSON.stringify(page.viewport)) onChange({ ...page, viewport: bounded });
            }}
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
        <FlowCanvasToolDock tool={tool} onToolChange={setTool} />
        <FlowCanvasAddButton
          label={t("addNode")}
          tourTarget="flow-add-node"
          className="absolute top-4 right-4 z-10"
          onClick={() => {
            setPickerPosition(null);
            setPickerOpen(true);
          }}
          disabled={page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes}
        />
      </div>
      <AuthoringPickerDialog
        open={pickerOpen}
        title={t("pickerTitle")}
        searchPlaceholder={t("pickerSearch")}
        groupOrder={flowNodePickerGroupOrder(nodesT)}
        items={[
          ...creatableFlowPageNodeSpecs().map((spec) => ({
            id: spec.type,
            label: kindLabel(spec.type, spec.label),
            hint: pickerHint(spec.type, spec.hint),
            searchTerms: globalGameplayEventDescriptor(spec.type)?.searchTerms,
            group: flowNodePickerGroup(spec.type, spec.category, nodesT),
            value: spec,
            icon: flowNodePresentation(spec.type, spec.category).icon,
            ...lockedPickerFields(lockOf(spec.type)),
          })),
          ...extensionRows,
        ]}
        status={
          serverId && catalog.isError ? (
            <div className="flex items-center justify-between gap-3 px-1 pb-3 text-sm" role="status">
              <span>{extensionT("failed")}</span>
              <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
                {extensionT("retry")}
              </Button>
            </div>
          ) : null
        }
        onPick={(spec) => {
          if (spec) addNode(spec);
        }}
        onClose={() => {
          setPickerPosition(null);
          setPickerOpen(false);
        }}
      />
    </div>
  );
}
