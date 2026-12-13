package com.apeyron.theatron.api.runtime;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class RuntimeResourceReferenceTest {
    @Test void moduleReferencesAcceptOpaqueModuleKeys() {
        for (String key : new String[] { "story:chapter/score", "a".repeat(512), "scenario:" + "a".repeat(64) + ":1/direct:placement/region:" + "b".repeat(96), "n".repeat(32) + ":" + "k".repeat(96) }) {
            assertEquals(key, new RuntimeResourceReference("theatron:variable", key).key());
        }
        for (String key : new String[] { "a".repeat(513), "/absolute/path", "story:chapter\\score", "story:space key" }) {
            assertThrows(IllegalArgumentException.class, () -> new RuntimeResourceReference("theatron:variable", key));
        }
    }
}
