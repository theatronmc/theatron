package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.readText

class PublicationWireTest {
    private fun fixture(name: String) = JsonParser.parseString(Path.of(System.getProperty("theatron.extensionFixtures"), name).readText())

    @Test fun `portable publication wire cases agree with TypeScript`() {
        val bases = fixture("publication-wire-v1.json").obj()
        for (case in fixture("publication-wire-cases-v1.json").asJsonArray) {
            val kind = PublicationWire.Kind.entries.first { it.root == case.text("target") }
            val value = bases[kind.root].deepCopy()
            for (patch in case.items("patches")) {
                val keys = patch.text("path").removePrefix("/").split('/')
                var parent = value
                for (key in keys.dropLast(1)) parent = if (parent.isJsonArray) parent.asJsonArray[key.toInt()] else parent.obj()[key]
                val key = keys.last()
                if (parent.isJsonArray) {
                    if (patch.text("op") == "remove") parent.asJsonArray.remove(key.toInt())
                    else if (key.toInt() == parent.asJsonArray.size()) parent.asJsonArray.add(patch.obj()["value"].deepCopy())
                    else parent.asJsonArray.set(key.toInt(), patch.obj()["value"].deepCopy())
                } else if (patch.text("op") == "remove") parent.obj().remove(key)
                else parent.obj().add(key, patch.obj()["value"].deepCopy())
            }
            val errors = PublicationWire.validate(value, kind)
            assertEquals(case.obj()["valid"].asBoolean, errors.isEmpty(), case.text("name") + ": " + errors)
            if (errors.isNotEmpty()) assertThrows(IllegalArgumentException::class.java) { PublicationWire.read(value, kind) }
        }
    }

    @Test fun `successful output is detached and aggregate edges are bounded`() {
        val value = fixture("publication-wire-v1.json").obj()["compiledGraph"].obj()
        val read = PublicationWire.read(value, PublicationWire.Kind.COMPILED_GRAPH)
        value.items("nodes")[0].obj()["configuration"].obj().addProperty("changed", true)
        assertEquals(JsonObject(), read.items("nodes")[0].obj()["configuration"])
        for (node in value.items("nodes")) node.obj().add("execution", JsonArray().apply {
            repeat(600) { index -> add(JsonObject().apply {
                addProperty("output", "port$index"); addProperty("node", "message"); addProperty("input", "in")
            }) }
        })
        assertFalse(PublicationWire.validate(value, PublicationWire.Kind.COMPILED_GRAPH).isEmpty())
    }

    @Test fun `empty installation works and collection bounds refuse`() {
        val value = fixture("publication-wire-v1.json").obj()["dependencyLock"].obj()
        for (key in listOf("roots", "releases", "modules")) value.add(key, JsonArray())
        assertTrue(PublicationWire.validate(value, PublicationWire.Kind.DEPENDENCY_LOCK).isEmpty())
        val baseline = fixture("publication-wire-v1.json").obj()["dependencyLock"].obj()
        value.add("roots", baseline["roots"]); value.add("releases", baseline["releases"])
        value.add("modules", JsonArray().apply { repeat(129) { index -> add(JsonObject().apply {
            addProperty("id", "example:contract$index"); addProperty("version", "1.0.0")
        }) } })
        assertFalse(PublicationWire.validate(value, PublicationWire.Kind.DEPENDENCY_LOCK).isEmpty())
    }
}
