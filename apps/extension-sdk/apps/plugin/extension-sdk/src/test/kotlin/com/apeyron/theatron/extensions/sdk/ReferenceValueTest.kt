package com.apeyron.theatron.extensions.sdk

import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class ReferenceValueTest {
    @Test fun `extension values accept opaque module resource keys`() {
        for (key in listOf("story:chapter/score", "a".repeat(512), "scenario:" + "a".repeat(64) + ":1/direct:placement/region:" + "b".repeat(96), "n".repeat(32) + ":" + "k".repeat(96)))
            assertEquals(key, EntryValue.ReferenceValue("theatron:variable", key).key)
        for (key in listOf("a".repeat(513), "/absolute/path", "story:chapter\\score", "story:space key"))
            assertThrows(IllegalArgumentException::class.java) { EntryValue.ReferenceValue("theatron:variable", key) }
    }
}
