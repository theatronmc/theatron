import type { ClipboardEvent } from "react";
import { useTranslations } from "next-intl";
import type { FlowPageBody } from "@apeyron-engineering/shared-types";
import {
  copyFlowSelection,
  editingFlowText,
  FlowClipboardError,
  pasteFlowSelection,
} from "@/features/studio-flow/components/flow/flow-clipboard";
import { toReactNodes } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

type CanvasState = ReturnType<typeof usePageCanvasState>;

/** Copy the selected nodes as text and paste them back at the pointer, or at the canvas center. */
export function usePageCanvasClipboard({
  page,
  compositionId,
  disabled,
  onChange,
  state,
}: {
  page: FlowPageBody;
  compositionId?: string;
  disabled?: boolean;
  onChange: (page: FlowPageBody) => boolean;
  state: Pick<
    CanvasState,
    "nodes" | "setNodes" | "cursor" | "pastedSelection" | "screenToFlowPosition" | "setConnectionError"
  >;
}) {
  const t = useTranslations("FlowCanvas");
  const { nodes, setNodes, cursor, pastedSelection, screenToFlowPosition, setConnectionError } = state;

  const pasteFailure = (error: unknown) => {
    if (error instanceof FlowClipboardError && error.reason !== "graph") return t(`pasteErrors.${error.reason}`);
    return error instanceof Error ? error.message : t("pasteFailed");
  };
  const applyPaste = (next: FlowPageBody) => {
    if (!onChange(next)) return;
    const previous = new Set(page.nodes.map((node) => node.id));
    const previousEdges = new Set(page.edges.map((edge) => edge.id));
    pastedSelection.current = {
      nodes: new Set(next.nodes.filter((node) => !previous.has(node.id)).map((node) => node.id)),
      edges: new Set(next.edges.filter((edge) => !previousEdges.has(edge.id)).map((edge) => edge.id)),
    };
    setNodes(toReactNodes(next.nodes).map((node) => ({ ...node, selected: !previous.has(node.id) })));
    setConnectionError(null);
  };

  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled || editingFlowText(event.target) || !compositionId) return;
    const ids = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    if (!ids.size) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", copyFlowSelection(page, ids, compositionId));
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled || editingFlowText(event.target) || !compositionId) return;
    try {
      const bounds = event.currentTarget.getBoundingClientRect();
      const position = screenToFlowPosition(
        cursor.current ?? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
      );
      const next = pasteFlowSelection(event.clipboardData.getData("text/plain"), page, compositionId, position);
      if (!next) return;
      event.preventDefault();
      applyPaste(next);
    } catch (error) {
      event.preventDefault();
      setConnectionError(pasteFailure(error));
    }
  };

  return { onCopy, onPaste };
}
