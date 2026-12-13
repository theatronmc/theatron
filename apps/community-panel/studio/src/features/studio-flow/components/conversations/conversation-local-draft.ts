import { CONVERSATION_SCHEMA_VERSION, type ConversationDefinition } from "@apeyron-engineering/shared-types";

function key(serverId: string, conversationId: string): string {
  return `theatron:conversation-draft:${serverId}:${conversationId}`;
}

export function rememberConversationDraft(
  serverId: string,
  conversation: ConversationDefinition,
): void {
  try {
    sessionStorage.setItem(
      key(serverId, conversation.id),
      JSON.stringify(conversation),
    );
  } catch {
    // The editor keeps its draft in memory if cross-route storage fails.
  }
}

export function readConversationDraft(
  serverId: string,
  conversationId: string,
): ConversationDefinition | null {
  try {
    const raw = sessionStorage.getItem(key(serverId, conversationId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<ConversationDefinition>;
    const valid = value.schemaVersion === CONVERSATION_SCHEMA_VERSION &&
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

export function forgetConversationDraft(
  serverId: string,
  conversationId: string,
): void {
  try {
    sessionStorage.removeItem(key(serverId, conversationId));
  } catch {
    // A failed cleanup does not invalidate the saved dialogue.
  }
}
