package com.apeyron.theatron.extensions.sdk

import com.apeyron.theatron.extensions.standard.ExtensionStandard
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class EnumChoiceTest {
    private fun descriptor(default: String = "eq") = extension("test:choices", "1.0.0", "paper-1.21.4") {
        module("theatron:flow", "1.0.0")
        entry("test:compare", "action", "Compare", "theatron:flow") {
            enumChoice("operator", "Comparison", linkedMapOf("eq" to "Equal to", "neq" to "Not equal to"), default)
            port("in", "input")
        }
    }.getAsJsonArray("entries").single().asJsonObject

    @Test fun `readable labels cannot replace canonical enum configuration`() {
        val entry = descriptor()
        assertEquals("Equal to", entry.getAsJsonObject("presentation").getAsJsonArray("enumValues")[0].asJsonObject["label"].asString)
        assertTrue(ExtensionStandard.validateConfiguration(entry, JsonParser.parseString("""{"operator":"eq"}""")).isEmpty())
        assertFalse(ExtensionStandard.validateConfiguration(entry, JsonParser.parseString("""{"operator":"Equal to"}""")).isEmpty())
        assertThrows(IllegalArgumentException::class.java) { descriptor("Equal to") }
    }
}
