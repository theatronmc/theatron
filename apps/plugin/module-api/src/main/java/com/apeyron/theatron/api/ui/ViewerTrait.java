package com.apeyron.theatron.api.ui;

/**
 * What a viewer's client can do (ADR-0151 §4). The catalog is closed: a module states facts about a
 * player with these values and can never invent one. Adding a trait is a {@code module-api} change,
 * reviewed like any other contract change.
 */
public enum ViewerTrait {
    /**
     * The client has native forms: a Bedrock client, through Floodgate. The same client shows chat as
     * a fading overlay and draws a text display as a plain name tag, which is why the Bedrock Prompt
     * renderer (a speech bubble with the choices in the action bar) requires this trait.
     */
    FORMS,
    /** Item, block and text display entities are drawn. */
    DISPLAY_ENTITIES,
    /** Resource-pack glyphs in custom fonts are drawn. */
    CUSTOM_GLYPHS,
    /** A sidebar whose score numbers are blanked by the server stays blank. */
    SIDEBAR_BLANK_SCORES,
    /**
     * The client honours the server's jump-strength attribute, so a jump can be taken as input and
     * nearly suppressed. A Bedrock client jumps whatever the attribute says.
     */
    JUMP_STRENGTH
}
