import type { FlowPageBody, Incompatibility, VocabularyRoot } from "@apeyron-engineering/shared-types";
import { canvasNodeSpec } from "@/features/studio-flow/components/flow/canvas/canvas-model";

type ReasonText = (key: `incompatibleConnection.${VocabularyRoot}`, values: { node: string }) => string;

export function incompatibleConnectionMessage(
  page: FlowPageBody,
  reason: Incompatibility,
  t: ReasonText,
  kindLabel: (type: string, fallback: string) => string,
): string {
  const node = page.nodes.find((candidate) => candidate.id === reason.nodeId);
  const name = node ? String(node.config.label ?? kindLabel(node.nodeType, canvasNodeSpec(node).label)) : "";
  return t(`incompatibleConnection.${reason.rootKind}`, { node: name });
}
