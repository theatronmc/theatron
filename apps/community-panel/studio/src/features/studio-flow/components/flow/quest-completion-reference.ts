import type { FlowPageNode } from "@apeyron-engineering/shared-types";

type CompletionReferenceNode = Pick<FlowPageNode, "nodeType" | "config">;

export function isQuestCompletionReferenceNode(node: CompletionReferenceNode): boolean {
  return node.nodeType === "event.quest-completed";
}

export function completionReferenceTargetId(node: CompletionReferenceNode): string | null {
  return isQuestCompletionReferenceNode(node) && typeof node.config.questRef === "string" && node.config.questRef
    ? node.config.questRef
    : null;
}
