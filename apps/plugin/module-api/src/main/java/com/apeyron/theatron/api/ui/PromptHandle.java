package com.apeyron.theatron.api.ui;

/** An open Prompt, owned by the feature that asked for it. */
public interface PromptHandle {
    /** The same prompt with a new frame; a renderer redraws only what changed. */
    void update(PromptView view);

    /** Takes the prompt down. The feature closed it, so no {@link PromptAnswers#onClosed} follows. */
    void close();

    /**
     * The viewer interacted with the prompt's anchor in the world (right-clicked the speaking NPC).
     * A renderer that gives that gesture a meaning (the chat renderer treats it like its confirm key)
     * answers through {@link PromptAnswers} and returns {@code true}; otherwise the feature decides.
     */
    default boolean interact() {
        return false;
    }
}
