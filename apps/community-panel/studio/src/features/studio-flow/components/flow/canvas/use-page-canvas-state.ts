import { npcSheetPath } from "@/lib/studio-route-contract";
import { npcPlacementMapPath } from "@/features/authoring-kernel/public";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  npcPlacementSubject,
} from "@apeyron-engineering/shared-types";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useServerNavigationGuard } from "@/components/navigation/server-save-guard";
import { useReactFlow, useNodesState, useNodesInitialized } from "@xyflow/react";
import { type FlowCanvasTool } from "@/features/studio-flow/components/flow/flow-canvas-chrome";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { useFlowPageHistory } from "@/features/studio-flow/components/flow/use-flow-page-history";
import {
  orderedQuestObjectives,
  type FlowPageBody,
  type FlowPageNode,
  type FlowNodeReferenceInput,
  isFlowGateConditionEdge,
} from "@apeyron-engineering/shared-types";
import { useFlowNodeLock } from "@/features/studio-flow/hooks/use-flow-node-lock";
import {
  flowNodePresentation,
  visibleFlowNodeReferenceInputs,
} from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { inspectObjectiveProgress } from "@/features/studio-flow/components/flow/objective-progress-reference";
import {
  flowEventValues,
  flowPlayerAvailability,
} from "@/features/studio-flow/components/flow/flow-inspector-presentation";
import { isQuestCompletionReferenceNode } from "@/features/studio-flow/components/flow/quest-completion-reference";
import { hasPageNodeEditor } from "@/features/studio-flow/components/flow/page-node-editors";
import { openedDialogue } from "@/features/studio-flow/components/flow/page-dialogues";
import {
  canvasNodeSpec,
  type PageCanvasNode,
  toReactNodes,
} from "@/features/studio-flow/components/flow/canvas/canvas-model";
import { createStableNodeDecorator } from "@/features/studio-flow/components/flow/canvas/canvas-node-data";
import type { FlowPageCanvasProps } from "@/features/studio-flow/components/flow/canvas/canvas-model";

export function usePageCanvasState({
  page,
  savedPage,
  isDirty,
  onChange,
  referencePages,
  serverId,
}: Pick<FlowPageCanvasProps, "page" | "savedPage" | "isDirty" | "onChange" | "referencePages" | "serverId"> & {
  referencePages: FlowPageBody[];
}) {
  const t = useTranslations("FlowCanvas");
  const referenceT = useTranslations("FlowInspectorReference");
  const { t: nodesT, kindLabel, pickerHint } = useFlowNodeText();
  const restoreHistory = useFlowPageHistory(page, savedPage, isDirty, onChange);
  const allPages = useMemo(
    () => [...referencePages.filter((entry) => entry.pageId !== page.pageId), page],
    [referencePages, page],
  );
  const canvasRef = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<string | undefined>(undefined);
  const nodesInitialized = useNodesInitialized();
  const authoredViewportGesture = useRef(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<PageCanvasNode>(toReactNodes(page.nodes));
  const [decorate] = useState(createStableNodeDecorator);
  const displayNodes = useMemo(() => {
    const labels = new Map<string, string>();
    for (const quest of allPages.flatMap((entry) => entry.nodes).filter((node) => node.nodeType === "quest")) {
      const sequential = quest.config.objectiveMode === "sequential";
      labels.set(quest.id, sequential ? t("inSequence") : t("anyOrder"));
      if (sequential)
        orderedQuestObjectives(allPages, quest.id).forEach((objective, index) =>
          labels.set(objective.id, t("step", { number: String(index + 1) })),
        );
    }
    const summary = (node: FlowPageNode) =>
      node.nodeType !== "action.conversation"
        ? undefined
        : String(openedDialogue(page, node)?.config.label ?? t("chooseDialogue"));
    return nodes.map((node) =>
      decorate(node, { sequenceLabel: labels.get(node.id), summary: summary(node.data.node) }),
    );
  }, [nodes, allPages, page, t, decorate]);
  const [viewport, setViewport] = useState(page.viewport);
  const [selectedId, setSelectedId] = useState("");
  const [placementSubject, setPlacementSubject] = useState<string | null>(null);
  const [editorNodeId, setEditorNodeId] = useState<string | null>(null);
  const router = useRouter();
  const { requestTransition } = useServerNavigationGuard();
  const npcSheetHref = (npc: FlowPageNode): string | undefined =>
    serverId
      ? npcSheetPath(
          serverId,
          String(
            page.nodes.find(
              (node) => node.nodeType === "placement" && npcPlacementSubject(page, node.id)?.id === npc.id,
            )?.config.world ?? "world",
          ),
          `node:${npc.id}`,
        )
      : undefined;
  const openDedicatedEditor = (node: FlowPageNode): boolean => {
    const sheetHref = node.nodeType === "npc" ? npcSheetHref(node) : undefined;
    if (sheetHref) {
      requestTransition(() => router.push(sheetHref));
      return true;
    }
    if (serverId && node.nodeType === "placement") {
      requestTransition(() => router.push(npcPlacementMapPath(serverId, page.pageId, node)));
      return true;
    }
    const opened = node.nodeType === "action.conversation" ? openedDialogue(page, node) : node;
    if (!opened || !hasPageNodeEditor(opened)) return false;
    setEditorNodeId(opened.id);
    return true;
  };
  const [tool, setTool] = useState<FlowCanvasTool>("pan");
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const { screenToFlowPosition, getNodesBounds } = useReactFlow();
  const pastedSelection = useRef<{ nodes: Set<string>; edges: Set<string> } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPosition, setPickerPosition] = useState<{ x: number; y: number } | null>(null);
  const lockOf = useFlowNodeLock();
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const selected = page.nodes.find((node) => node.id === selectedId);
  const parentQuest = allPages
    .flatMap((entry) => entry.nodes)
    .find((node) => node.nodeType === "quest" && node.id === selected?.config.questRef);
  const siblings = parentQuest ? orderedQuestObjectives(allPages, parentQuest.id) : [];
  const selectedSpec = selected ? canvasNodeSpec(selected) : undefined;
  const eventValues = useMemo(
    () => (selected ? flowEventValues(page, selected.id, nodesT) : []),
    [page, selected, nodesT],
  );
  const playerAvailability = useMemo(
    () => (selected ? flowPlayerAvailability(page, selected.id) : "required"),
    [page, selected],
  );
  const eventReferences = eventValues.map((value) => `{event.${value.key}}`);
  const selectedGateEdges =
    selected?.nodeType === "condition.gate" ? page.edges.filter((edge) => edge.target === selected.id) : [];
  const selectedGateHasInput = selectedGateEdges.length > 0;
  const selectedGateHasCondition =
    selected?.nodeType === "condition.gate" && selectedGateEdges.some((edge) => isFlowGateConditionEdge(page, edge));
  const selectedGateHasExecution =
    selected?.nodeType === "condition.gate" && selectedGateEdges.some((edge) => !isFlowGateConditionEdge(page, edge));
  const selectedExtension =
    selected?.nodeType === EXTENSION_ENTRY_NODE_TYPE ? extensionEntryNodeConfig(selected.config) : undefined;
  const selectedPresentation = selectedSpec
    ? flowNodePresentation(selectedSpec.type, selectedSpec.category, selectedExtension)
    : null;
  const SelectedIcon = selectedPresentation?.icon;
  const completionReferenceInput: FlowNodeReferenceInput | undefined =
    selected && isQuestCompletionReferenceNode(selected)
      ? { configKey: "questRef", label: "Quest", acceptsNodeTypes: ["quest"], required: true }
      : undefined;
  const referenceInputs = visibleFlowNodeReferenceInputs(selected?.nodeType ?? "").filter(
    (input) => input.configKey !== completionReferenceInput?.configKey,
  );
  const objectiveProgress = selected ? inspectObjectiveProgress(page, selected, referenceT) : undefined;

  return {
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
  };
}
