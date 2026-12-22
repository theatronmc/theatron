import { CONVERSATION_SCHEMA_VERSION, type ConversationDefinition } from "@apeyron-engineering/shared-types";
import { ignoreBrowserRefusal } from "@/lib/ignore-browser-refusal";

function key(serverId: string, conversationId: string): string {
  return `theatron:conversation-draft:${serverId}:${conversationId}`;
}

export function readConversationDraft(serverId: string, conversationId: string): ConversationDefinition | null {
  try {
    const raw = sessionStorage.getItem(key(serverId, conversationId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ConversationDefinition>;
    const valid =
      value.schemaVersion === CONVERSATION_SCHEMA_VERSION &&
      value.id === conversationId &&
      typeof value.title === "string" &&
      Array.isArray(value.nodes) &&
      Array.isArray(value.edges);
    if (!valid) {
      sessionStorage.removeItem(key(serverId, conversationId));
      return null;
    }
    return value as ConversationDefinition;
  } catch {
    return null;
  }
}

export function forgetConversationDraft(serverId: string, conversationId: string): void {
  ignoreBrowserRefusal(() => sessionStorage.removeItem(key(serverId, conversationId)));
}

/** @public */
export function rememberConversationDraft(serverId: string, conversation: ConversationDefinition): void {
  const serialized = JSON.stringify(conversation);
  ignoreBrowserRefusal(() => sessionStorage.setItem(key(serverId, conversation.id), serialized));
}
