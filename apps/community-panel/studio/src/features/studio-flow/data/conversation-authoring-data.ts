"use client";

export {
  conversationAuthoringQueryOptions,
  useConversationAuthoringProjection,
  useConversationAuthoringContext,
} from "@/features/studio-flow/api/conversation-authoring";
export { useSaveCompositionUnit } from "@/features/authoring-kernel/api/save-composition-unit";
export { useServerComposition } from "@/features/authoring-kernel/api/server-composition";
import { ApiError } from "@/lib/api-client";

export function isConversationNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** Read the NPC page ID from a redirected dialogue’s 404 response. */
export function conversationPageOf(error: unknown): { pageId: string; nodeId: string } | null {
  if (!(error instanceof ApiError) || error.status !== 404) return null;
  const inner = (error.details as { error?: unknown } | undefined)?.error;
  if (!inner || typeof inner !== "object") return null;
  const { code, pageId, nodeId } = inner as Record<string, unknown>;
  return code === "authoring.conversation.on-npc-page" && typeof pageId === "string" && typeof nodeId === "string"
    ? { pageId, nodeId }
    : null;
}
