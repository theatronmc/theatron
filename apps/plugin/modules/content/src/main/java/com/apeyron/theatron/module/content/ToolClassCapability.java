package com.apeyron.theatron.module.content;

/**
 * {@code theatron:tool-class} v1, the reference's {@code M.itemtype}: one qualified class key a Custom Item declares itself as,
 * which break rules match. The reference ranks a free-form type string as a mining tier; Theatron matches a qualified class and
 * expresses progression through rule order and native materials and tags (see {@code specs/items/contracts.md}).
 */
record ToolClassCapability(String id, String classKey) implements ContentPlan.CapabilityDefinition {
    static final String ID = "theatron:tool-class";
    /** The plugin's bound; matches {@code RuntimeContractConstraints}' namespaced-key pattern. */
    static final int MAX_LENGTH = 128;
    private static final String CLASS_KEY_PATTERN = "[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}";

    ToolClassCapability {
        if (classKey == null || classKey.isBlank() || classKey.length() > MAX_LENGTH
            || !classKey.matches(CLASS_KEY_PATTERN) || classKey.startsWith("minecraft:")) {
            throw new IllegalArgumentException("Invalid tool class key");
        }
    }
}
