package com.apeyron.theatron.api.ui;

import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.conversation.ConversationText;

import java.util.List;
import java.util.Objects;

/**
 * One frame of the Prompt primitive (ADR-0151): who speaks, what they say, and how the viewer may
 * answer. It says what to show, never how; a renderer may ignore a hint its client cannot honour.
 *
 * @param promptId      stable for one feature session; renderers never interpret it
 * @param speaker       the speaker's display name, shown literally
 * @param body          the resolved prose (placeholders already substituted by the feature)
 * @param choices       the answers the viewer may pick, in order; empty for a plain line
 * @param acceptsReply  whether a typed free reply is an answer
 * @param continueLabel the label of the continue action when there are no choices ("Continue",
 *                      "Finish"); {@code null} when the line offers none
 * @param hints         optional presentation hints
 * @param anchor        the speaker in the world (an NPC): its placement key and live position, for
 *                      renderers that place UI near it; {@code null} when the prompt has no speaker
 */
public record PromptView(
    String promptId,
    String speaker,
    ConversationText body,
    List<Choice> choices,
    boolean acceptsReply,
    String continueLabel,
    Hints hints,
    ConversationAnchor anchor
) {
    public PromptView {
        Objects.requireNonNull(promptId, "promptId");
        Objects.requireNonNull(speaker, "speaker");
        Objects.requireNonNull(body, "body");
        choices = List.copyOf(choices);
        hints = hints == null ? Hints.NONE : hints;
        if (!choices.isEmpty()) continueLabel = null;
    }

    /** The continue action as a verb for an instruction ("continue", "finish"), whatever the renderer. */
    public String continueAction() {
        return continueLabel == null ? "continue" : continueLabel.toLowerCase(java.util.Locale.ROOT);
    }

    /**
     * An answer the viewer may pick. {@code id} is the feature's key for it, stable across frames;
     * renderers answer with the choice's index, never its id.
     */
    public record Choice(String id, String label, boolean enabled) {
        public Choice {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(label, "label");
        }
    }

    /** @param revealGradually reveal the body progressively (a typewriter), when the client can */
    public record Hints(boolean revealGradually) {
        public static final Hints NONE = new Hints(false);
    }
}
