import { useTranslations } from "next-intl";
import {
  FLOW_BOOK_CANVAS_LIMITS,
  npcTrigger,
  type FlowPageBody,
  type FlowPageNode,
  type FlowPageNodeSpec,
} from "@apeyron-engineering/shared-types";
import { insertUnlinkedFlowNode } from "@/features/studio-flow/components/flow/flow-editor-presentation";
import { useFlowNodeText } from "@/features/studio-flow/components/flow/flow-node-text";
import { toReactNodes } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import {
  attachedToSubject,
  createCanvasNode,
  insertionSpot,
  lonelySpeaker,
  npcTemplateAt,
  triggerSubject,
  withDialogue,
  type AddedContent,
} from "@/features/studio-flow/components/flow/canvas/canvas-node-factory";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

interface PageCanvasNodeInsertionOptions {
  page: FlowPageBody;
  onChange: (page: FlowPageBody) => boolean;
  state: Pick<
    CanvasState,
    | "selected"
    | "viewport"
    | "pickerPosition"
    | "setPickerPosition"
    | "setPickerOpen"
    | "setConnectionError"
    | "setSelectedId"
    | "setNodes"
  >;
}

/** Add the node the picker chose, with the nodes and links its kind brings along. */
export function usePageCanvasNodeInsertion({ page, onChange, state }: PageCanvasNodeInsertionOptions) {
  const t = useTranslations("FlowCanvas");
  const { kindLabel } = useFlowNodeText();
  const { selected, viewport, pickerPosition, setPickerPosition, setPickerOpen, setConnectionError } = state;
  const { setSelectedId, setNodes } = state;

  const seedLabel = (spec: FlowPageNodeSpec): unknown => {
    const given = spec.defaultConfig.label;
    if (typeof given !== "string") return given;
    if (spec.type === "quest") return t("newQuest");
    if (spec.type === "objective.generic") return t("newObjective");
    return given === spec.label ? kindLabel(spec.type, spec.label) : given;
  };
  const dialogueFor = (opener: FlowPageNode): AddedContent => {
    const speaker = lonelySpeaker(page);
    const title = speaker ? t("dialogueNamed", { speaker }) : t("newDialogue");
    return withDialogue(opener, kindLabel("action.conversation", "Open dialogue"), title);
  };
  const addedContent = (spec: FlowPageNodeSpec, node: FlowPageNode, subject: FlowPageNode | undefined) => {
    if (spec.type === "npc") return npcTemplateAt(page, node.x, node.y, t("newNpc"));
    if (spec.type === "action.conversation") return dialogueFor(node);
    return subject ? attachedToSubject(node, subject) : undefined;
  };
  const closePicker = () => {
    setPickerPosition(null);
    setPickerOpen(false);
  };

  return (spec: FlowPageNodeSpec) => {
    if (page.nodes.length >= FLOW_BOOK_CANVAS_LIMITS.nodes) return;
    const node = createCanvasNode(spec, insertionSpot(page, selected, viewport, pickerPosition), seedLabel(spec));
    const isTrigger = Boolean(npcTrigger(spec.type));
    const subject = isTrigger ? triggerSubject(page, selected) : undefined;
    if (isTrigger && !subject) {
      setConnectionError(t("selectNpcForTrigger"));
      closePicker();
      return;
    }
    const added = addedContent(spec, node, subject);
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
    closePicker();
  };
}
