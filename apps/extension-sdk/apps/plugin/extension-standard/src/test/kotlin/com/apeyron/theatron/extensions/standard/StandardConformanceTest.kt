package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonArray
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.readText

class StandardConformanceTest {
    private fun fixture(name: String) = JsonParser.parseString(Path.of(System.getProperty("theatron.extensionFixtures"), name).readText())
    private val manifest get() = fixture("manifest-v1.json")

    @Test fun `all portable manifest and release cases agree with TypeScript`() {
        val manifest = manifest
        val release = fixture("release-v1.json")
        assertTrue(ExtensionStandard.validateManifest(manifest).isEmpty())
        assertTrue(ExtensionStandard.validateRelease(release, manifest).isEmpty())
        for (case in fixture("manifest-cases-v1.json").asJsonArray) {
            val candidate = (if (case.text("target") == "manifest") manifest else release).deepCopy()
            for (patch in case.items("patches")) {
                val keys = patch.text("path").removePrefix("/").split('/')
                var parent = candidate
                for (key in keys.dropLast(1)) parent = if (parent.isJsonArray) parent.asJsonArray[key.toInt()] else parent.obj()[key]
                val key = keys.last()
                if (parent.isJsonArray) {
                    if (patch.text("op") == "remove") parent.asJsonArray.remove(key.toInt())
                    else if (key.toInt() == parent.asJsonArray.size()) parent.asJsonArray.add(patch.obj()["value"].deepCopy())
                    else parent.asJsonArray.set(key.toInt(), patch.obj()["value"].deepCopy())
                } else if (patch.text("op") == "remove") parent.obj().remove(key)
                else parent.obj().add(key, patch.obj()["value"].deepCopy())
            }
            val errors = if (case.text("target") == "manifest") ExtensionStandard.validateManifest(candidate) else ExtensionStandard.validateRelease(candidate, manifest)
            assertEquals(case.obj()["valid"].asBoolean, errors.isEmpty(), case.text("name") + ": " + errors)
        }
    }

    @Test fun `portable field and constraint cases agree with TypeScript`() {
        val manifest = manifest
        for (case in fixture("configuration-cases-v1.json").asJsonArray) {
            val entry = manifest.items("entries").first { it.text("id") == case.text("entry") }
            assertEquals(case.obj()["valid"].asBoolean, ExtensionStandard.validateConfiguration(entry, case.obj()["value"]).isEmpty(), case.toString())
        }
        val kinds = manifest.items("entries")[2].deepCopy()
        kinds.obj().add("configuration", fixture("configuration-schema-v1.json"))
        kinds.obj()["presentation"].obj().add("controls", JsonArray())
        kinds.obj().add("constraints", JsonParser.parseString("""[{"schema":"settings","left":"enabled","operator":"requires","right":"details","message":"Details required when enabled"}]"""))
        val complete = manifest.deepCopy(); complete.obj().add("entries", JsonArray().apply { add(kinds) })
        assertTrue(ExtensionStandard.validateManifest(complete).isEmpty())
        for (case in fixture("schema-kind-cases-v1.json").asJsonArray) {
            assertEquals(case.obj()["valid"].asBoolean, ExtensionStandard.validateConfiguration(kinds, case.obj()["value"]).isEmpty(), case.text("name"))
        }
    }

    @Test fun `canonical bytes and hashes match independent vectors`() {
        for (vector in fixture("canonical-v1.json").asJsonArray) {
            assertEquals(vector.text("canonical"), CanonicalJson.encode(vector.obj()["value"]))
            assertEquals(vector.text("sha256"), CanonicalJson.digest(vector.obj()["value"]))
            assertEquals(vector.obj()["value"], CanonicalJson.parseCanonical(vector.text("canonical")))
        }
    }

    @Test fun `host rejects noncanonical transport and excessive resource use`() {
        for (text in listOf("""{"a":1,"a":2}""", """{"a":1.0}""", """{ "a":1}""")) assertThrows(Exception::class.java) { CanonicalJson.parseCanonical(text) }
        val invalid = listOf<JsonElement>(JsonPrimitive(Double.NaN), JsonPrimitive(Double.POSITIVE_INFINITY), JsonPrimitive(1.25), JsonPrimitive(9007199254740992L), JsonPrimitive("\uD800"), JsonPrimitive("a".repeat(CanonicalJson.MAX_BYTES)))
        for (value in invalid) assertThrows(Exception::class.java) { CanonicalJson.encode(value) }
        val cycle = JsonObject(); cycle.add("self", cycle)
        assertThrows(Exception::class.java) { CanonicalJson.encode(cycle) }
        var deep: JsonElement = JsonPrimitive(0)
        repeat(34) { deep = JsonArray().apply { add(deep) } }
        assertThrows(Exception::class.java) { CanonicalJson.encode(deep) }
        assertThrows(Exception::class.java) { CanonicalJson.parseCanonical("[".repeat(34) + "0" + "]".repeat(34)) }
        val wide = JsonArray(); repeat(CanonicalJson.MAX_VALUES + 1) { wide.add(0) }
        assertThrows(Exception::class.java) { CanonicalJson.encode(wide) }
    }
}
