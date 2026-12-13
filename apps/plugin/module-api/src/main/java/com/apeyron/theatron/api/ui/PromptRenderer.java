package com.apeyron.theatron.api.ui;

import org.bukkit.entity.Player;

/**
 * Draws the Prompt primitive for one kind of client and turns that client's input into
 * {@link PromptAnswers} (ADR-0151 §2). A renderer holds no feature state. It maps an interaction with
 * the prompt's anchor through {@link PromptHandle#interact()}.
 *
 * <p>Opening a prompt for a viewer who already has one open on this renderer replaces it: the
 * renderer keeps its presentation continuous and does not answer the previous prompt, which the
 * {@link Ui} closes with {@link PromptAnswers.Reason#REPLACED}. Called on the main thread.
 */
@FunctionalInterface
public interface PromptRenderer {
    PromptHandle open(Player viewer, PromptView view, PromptAnswers answers);

    /**
     * Whether this renderer can draw {@code view} at all (Sprint 197.4). The {@link Ui} skips a renderer
     * that declines, per prompt, and keeps looking down the ranking; the baseline accepts everything.
     */
    default boolean accepts(PromptView view) {
        return true;
    }
}
