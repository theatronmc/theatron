package com.apeyron.theatron.module.content;

import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * What a held stack is as a tool, as {@link ContentToolIdentityResolver} answers it: its active
 * Custom Item key (present only when the stack still names a key this generation's plan defines),
 * that Item's {@code theatron:tool-class} classification if it carries one, its native material and
 * the native item tags that material carries on the exact target. Break rules match against this.
 */
record ToolIdentity(Optional<String> itemKey, Optional<String> toolClass, String nativeMaterial,
                     Set<String> nativeItemTags) {
    ToolIdentity {
        Objects.requireNonNull(itemKey, "itemKey");
        Objects.requireNonNull(toolClass, "toolClass");
        if (nativeMaterial == null || nativeMaterial.isBlank()) {
            throw new IllegalArgumentException("native material is required");
        }
        nativeItemTags = Set.copyOf(nativeItemTags);
    }
}
