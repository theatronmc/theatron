package com.apeyron.theatron.api.ui;

/**
 * The answers a Prompt gives back to the feature that asked for it. Renderers call these on the
 * server's main thread only, and at most one {@link #onClosed} per prompt.
 */
public interface PromptAnswers {
    /** The viewer acknowledged a line without choices. */
    void onContinue();

    /** The viewer picked {@code PromptView.choices().get(index)}. */
    void onChoose(int index);

    /** The viewer typed a free reply (only when the view {@code acceptsReply}). */
    void onReply(String text);

    /** The prompt closed without an answer. Never called after the feature's own {@link PromptHandle#close()}. */
    void onClosed(Reason reason);

    enum Reason {
        /** The viewer closed the prompt. */
        DISMISSED,
        /** Another prompt for the same viewer took its place. */
        REPLACED,
        /** Its renderer went away (its module was disabled or quarantined); asking again lands on another. */
        RENDERER_UNAVAILABLE
    }
}
