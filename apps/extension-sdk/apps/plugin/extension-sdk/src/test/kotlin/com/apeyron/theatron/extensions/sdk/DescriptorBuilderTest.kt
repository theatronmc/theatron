package com.apeyron.theatron.extensions.sdk

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class DescriptorBuilderTest {
    @Test fun `invalid field defaults cannot become extension metadata`() {
        assertThrows(IllegalArgumentException::class.java) {
            extension("example:invalid", "1.0.0", "paper-1.21.4") {
                module("theatron:flow", "1.0.0")
                entry("example:message", "action", "Message", "theatron:flow") {
                    text("message", "Message", maxLength = 3, default = "too long")
                    port("in", "input")
                }
            }
        }
    }
    @Test fun `human branch labels stay outside executable port identity`() {
        val manifest = extension("example:labels", "1.0.0", "paper-1.21.4") {
            module("theatron:flow", "1.0.0")
            entry("example:message", "action", "Welcome", "theatron:flow") {
                description("Shown to the player after arrival.")
                port("in", "input", label = "Show welcome")
                port("out", "output", label = "Welcome shown", help = "Continue the story")
                port("error", "output", label = "Welcome failed")
            }
        }
        val entry = manifest.getAsJsonArray("entries")[0].asJsonObject
        assertEquals("Shown to the player after arrival.", entry.getAsJsonObject("presentation")["description"].asString)
        val executable = entry.getAsJsonArray("ports")[1].asJsonObject
        assertEquals("out", executable["id"].asString)
        assertFalse(executable.has("label"))
        val presentation = entry.getAsJsonObject("presentation").getAsJsonArray("ports")[1].asJsonObject
        assertEquals("out", presentation["port"].asString)
        assertEquals("Welcome shown", presentation["label"].asString)
        assertEquals("Continue the story", presentation["help"].asString)
    }

    @Test fun `port help cannot be orphaned from its label`() {
        assertThrows(IllegalArgumentException::class.java) {
            extension("example:labels", "1.0.0", "paper-1.21.4") {
                module("theatron:flow", "1.0.0")
                entry("example:message", "action", "Welcome", "theatron:flow") {
                    port("in", "input", help = "Unlabelled")
                }
            }
        }
    }

    @Test fun `structured port and context schemas are detached at declaration`() {
        val shape = com.google.gson.JsonParser.parseString("""{"root":"point","nodes":[{"id":"point","kind":"object","fields":[]}]}""").asJsonObject
        val manifest = extension("example:structured", "1.0.0", "paper-1.21.4") {
            module("theatron:flow", "1.0.0")
            entry("example:position", "value", "Position", "theatron:flow") {
                produces("example:position", "structured", "example:position", shape)
                port("value", "output", "value", "structured", "example:position", "example:position", schema = shape)
                shape.addProperty("root", "mutated")
            }
        }
        val entry = manifest.getAsJsonArray("entries")[0].asJsonObject
        for (section in listOf("ports", "produces")) {
            assertEquals("point", entry.getAsJsonArray(section)[0].asJsonObject.getAsJsonObject("type").getAsJsonObject("schema")["root"].asString)
        }
    }

}
