package com.apeyron.theatron.api.conversation;

import com.apeyron.theatron.api.Capability;
import org.bukkit.entity.Player;
import java.util.concurrent.CompletionStage;

/** Executes a compiled extension program while the Conversation module owns traversal. */
@FunctionalInterface
public interface ConversationActionExecutor {
    Capability<ConversationActionExecutor> CAPABILITY = new Capability<>("theatron:conversation-actions", ConversationActionExecutor.class);
    enum RewardMode { ALWAYS, ONCE_PER_PUBLICATION, COOLDOWN_PER_PLAYER }
    record Action(String graphKey, String root, RewardMode rewardMode, long cooldownSeconds) {
        public Action {
            if (graphKey == null || !graphKey.matches("module:conversation/[a-f0-9]{64}/[a-f0-9]{64}")
                || root == null || !root.matches("called[a-f0-9]{24}") || rewardMode == null
                || (rewardMode == RewardMode.COOLDOWN_PER_PLAYER ? cooldownSeconds <= 0 || cooldownSeconds > 31536000 : cooldownSeconds != 0))
                throw new IllegalArgumentException("Invalid compiled Conversation action");
        }
    }
    /**
     * True continues traversal; false interrupts it. No implicit retry of external effects.
     * {@code speakerKey} is the runtime key of the session speaker NPC (the session anchor), or null for a
     * session without one. A program whose start entry declares the speaker receives it as its NPC context.
     */
    CompletionStage<Boolean> execute(Player player, String conversationKey, String nodeId, String speakerKey, Action action);
}
