package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Path
import kotlin.io.path.readText

class GraphPreflightTest {
    private fun fixture() = JsonParser.parseString(Path.of(System.getProperty("theatron.extensionFixtures"), "graph-preflight-v1.json").readText()).obj()
    private fun entries(value: JsonObject) = value["manifest"].items("entries").associate { it.text("id") to it.obj() }

    @Test fun `cloud plans and adversarial projections agree on graph semantics`() {
        val fixture = fixture()
        assertTrue(ExtensionStandard.validateManifest(fixture["manifest"]).isEmpty())
        val entries = entries(fixture)
        for (case in fixture.items("cases")) {
            val errors = GraphPreflight.validate(case.obj()["compiled"], entries)
            assertEquals(case.obj()["valid"].asBoolean, errors.isEmpty(), case.text("name") + ": " + errors)
        }
    }

    @Test fun `entry hash revision configuration profile and execution order are checked before execution`() {
        val baseline = fixture()
        val plan = baseline.items("cases")[0].obj()["compiled"].obj()
        val entries = entries(baseline)
        val mutations: List<(JsonObject) -> Unit> = listOf(
            { it.items("nodes")[1].obj().addProperty("entrySha256", "0".repeat(64)) },
            { it.items("nodes")[1].obj().addProperty("revision", 2) },
            { it.items("nodes")[1].obj().addProperty("entryId", "demo:absent") },
            { it.items("nodes")[1].obj()["configuration"].obj().addProperty("injected", true) },
            { it.add("executionOrder", JsonArray().apply { add("message"); add("arrival") }) },
            { it.add("executionOrder", JsonArray().apply { add("arrival") }) },
            { it.items("nodes")[0].items("execution")[0].obj().addProperty("output", "textOut") },
            { it.items("nodes")[0].items("execution")[0].obj().addProperty("input", "text") },
        )
        for (mutate in mutations) {
            val candidate = plan.deepCopy(); mutate(candidate)
            assertFalse(GraphPreflight.validate(candidate, entries).isEmpty(), candidate.toString())
        }
        for ((field, value) in listOf("thread" to "async", "effect" to "idempotent")) {
            val changed = entries.mapValues { it.value.deepCopy() }
            changed.getValue("demo:message")["lifecycle"].obj().addProperty(field, value)
            val candidate = plan.deepCopy()
            candidate.items("nodes")[1].obj().addProperty("entrySha256", CanonicalJson.digest(changed.getValue("demo:message")))
            assertFalse(GraphPreflight.validate(candidate, changed).isEmpty())
        }
    }

    @Test fun `reference targets and supported runtime scopes cannot be widened`() {
        val baseline = fixture(); val entries = entries(baseline).mapValues { it.value.deepCopy() }
        val plan = baseline.items("cases").first { it.text("name") == "constant fills missing context" }.obj()["compiled"].obj()
        val source = entries.getValue("demo:constant")
        source.items("ports")[0].obj().add("type", JsonParser.parseString("""{"kind":"reference","target":"theatron:player"}"""))
        val target = entries.getValue("demo:message")
        val reference = JsonParser.parseString("""{"kind":"reference","target":"theatron:variable"}""")
        target.items("consumes")[0].obj().add("type", reference)
        target.items("ports").first { it.text("id") == "text" }.obj().add("type", reference)
        for (node in plan.items("nodes")) node.obj().addProperty("entrySha256", CanonicalJson.digest(entries.getValue(node.text("entryId"))))
        assertTrue(GraphPreflight.validate(plan, entries).any { it.contains("Invalid typed input binding") })
        val normal = baseline.items("cases")[0].obj()["compiled"].obj()
        val scoped = entries(baseline).mapValues { it.value.deepCopy() }
        scoped.getValue("demo:message").add("scopes", JsonArray().apply { add("entity") })
        normal.items("nodes")[1].obj().addProperty("entrySha256", CanonicalJson.digest(scoped.getValue("demo:message")))
        assertTrue(GraphPreflight.validate(normal, scoped).any { it.contains("Unsupported runtime profile") })
    }

    @Test fun `context remains bounded after merging produced values`() {
        val baseline = fixture(); val entries = entries(baseline).mapValues { it.value.deepCopy() }
        val plan = baseline.items("cases")[0].obj()["compiled"].obj()
        val produced = entries.getValue("demo:arrival")["produces"].asJsonArray
        repeat(63) { index -> produced.add(JsonObject().apply {
            addProperty("key", "demo:context$index"); add("type", JsonParser.parseString("""{"kind":"string"}"""))
        }) }
        entries.getValue("demo:message").add("produces", JsonArray().apply { add(JsonParser.parseString("""{"key":"demo:overflow","type":{"kind":"string"}}""")) })
        for (node in plan.items("nodes")) node.obj().addProperty("entrySha256", CanonicalJson.digest(entries.getValue(node.text("entryId"))))
        assertTrue(GraphPreflight.validate(plan, entries).any { it.contains("64 keys") })
    }
}
