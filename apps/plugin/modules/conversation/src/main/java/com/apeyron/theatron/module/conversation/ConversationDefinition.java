package com.apeyron.theatron.module.conversation;

import java.util.List;
import java.util.Map;
import com.google.gson.JsonObject;
import com.apeyron.theatron.api.conversation.ConversationText;

record ConversationDefinition(
    String key,
    String id,
    String title,
    String rootMessageId,
    Map<String, Node> nodes,
    Map<String, List<String>> children,
    Map<String, Map<String, String>> branches
) {
    ConversationDefinition(String key, String id, String title, String rootMessageId,
                           Map<String, Node> nodes, Map<String, List<String>> children) {
        this(key, id, title, rootMessageId, nodes, children, Map.of());
    }

    String branchChild(String nodeId, boolean result) {
        return branches.getOrDefault(nodeId, Map.of()).get(Boolean.toString(result));
    }
    Node node(String id) {
        return nodes.get(id);
    }

    List<String> childrenOf(String id) {
        return children.getOrDefault(id, List.of());
    }

    String firstLinearChild(String id) {
        for (String childId : childrenOf(id)) {
            Node child = node(childId);
            if (child != null && !"reply".equals(child.kind())) return childId;
        }
        return null;
    }

    record Node(
        String id,
        String kind,
        /** Message or Reply content, possibly holding Conversation Placeholders; null for other kinds. */
        ConversationText text,
        com.apeyron.theatron.api.conversation.ConversationActionExecutor.Action action,
        JsonObject condition
    ) {
        Node(String id, String kind, String text) {
            this(id, kind, content(kind, text), null, null);
        }

        Node(String id, String kind, String text, com.apeyron.theatron.api.conversation.ConversationActionExecutor.Action action) {
            this(id, kind, content(kind, text), action, null);
        }

        private static ConversationText content(String kind, String text) {
            return "message".equals(kind) || "reply".equals(kind) ? ConversationText.plain(text) : null;
        }
    }
}
