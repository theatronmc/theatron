import type { FlowPageBody, FlowPageNode } from "@apeyron-engineering/shared-types";

/** Dialogues live off canvas and are reached through “Open dialogue” nodes. */
export function isCanvasNode(node: Pick<FlowPageNode, "nodeType">): boolean {
  return node.nodeType !== "dialogue";
}

export function dialogueConversationId(node: Pick<FlowPageNode, "nodeType" | "config">): string | undefined {
  if (node.nodeType !== "dialogue") return undefined;
  const id = (node.config.conversation as { id?: unknown } | undefined)?.id;
  return typeof id === "string" && id ? id : undefined;
}

export function openedDialogue(
  page: Pick<FlowPageBody, "nodes">,
  opener: Pick<FlowPageNode, "nodeType" | "config">,
): FlowPageNode | undefined {
  if (opener.nodeType !== "action.conversation") return undefined;
  return page.nodes.find((node) => dialogueConversationId(node) === opener.config.conversationId);
}

/** Find dialogues that lose their last opener, including openers on other pages. */
export function dialoguesOrphanedBy(
  page: Pick<FlowPageBody, "nodes">,
  pages: ReadonlyArray<Pick<FlowPageBody, "nodes">>,
  removedIds: ReadonlySet<string>,
): FlowPageNode[] {
  const openers = pages.flatMap((entry) => entry.nodes).filter((node) => node.nodeType === "action.conversation");
  const removed = new Set(openers.filter((node) => removedIds.has(node.id)).map((node) => node.config.conversationId));
  const remaining = new Set(
    openers.filter((node) => !removedIds.has(node.id)).map((node) => node.config.conversationId),
  );
  return page.nodes.filter((node) => {
    const id = dialogueConversationId(node);
    return !!id && !removedIds.has(node.id) && removed.has(id) && !remaining.has(id);
  });
}
