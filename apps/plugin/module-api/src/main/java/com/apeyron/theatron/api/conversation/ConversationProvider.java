package com.apeyron.theatron.api.conversation;

import com.apeyron.theatron.api.Capability;
import org.bukkit.entity.Player;

/**
 * The conversation core (ADR-0151): sessions, traversal and session policy. It asks the {@code ui}
 * module for Prompts; nothing outside it draws a conversation.
 */
public interface ConversationProvider {
    Capability<ConversationProvider> CAPABILITY = new Capability<>("conversation", ConversationProvider.class);

    boolean open(Player player, String conversationId, String speakerName, ConversationAnchor anchor);
    default boolean openAndThen(
        Player player,
        String conversationId,
        String speakerName,
        ConversationAnchor anchor,
        Runnable onComplete
    ) {
        return false;
    }
    default boolean openAndThen(
        Player player,
        String conversationId,
        String speakerName,
        ConversationAnchor anchor,
        Runnable onComplete,
        Runnable onFailure
    ) {
        return openAndThen(player, conversationId, speakerName, anchor, onComplete);
    }
    boolean choose(Player player, String sessionId, String token);
    /**
     * The player interacted with the subject anchoring their conversation (right-clicked the
     * speaking NPC). Returns whether that conversation took the interaction; the core decides what it
     * means for the line on screen.
     */
    boolean interact(Player player, String anchorId);
    boolean choose(Player player, String token);
    void clear(Player player);
    void clearByAnchor(String anchorId);
    void clearAll();
}
