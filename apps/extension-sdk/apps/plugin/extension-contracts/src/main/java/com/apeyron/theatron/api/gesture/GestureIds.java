package com.apeyron.theatron.api.gesture;

/** Namespaced gesture-id rules; {@code theatron:} is reserved for bundled assets. */
public final class GestureIds {
    /** The Bundled Gesture Catalog clip a Conversation plays while its NPC speaks; every compiled clip set contains it. */
    public static final String TALK = "theatron:talk";
    private static final String NAMESPACED_KEY = "[a-z0-9_.-]+:[a-z0-9/._-]+";

    private GestureIds() { }

    public static boolean isValid(String id) {
        return id != null && id.matches(NAMESPACED_KEY);
    }

    public static boolean isBundledAsset(String id) {
        return isValid(id) && id.startsWith("theatron:");
    }
}
