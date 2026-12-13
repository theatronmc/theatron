package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.host.lifecycle.LifecycleFixture
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.extensions.standard.ConfigurationReference
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path

class PublicationQualificationTest {
    private val platform = HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt())
    private fun artifact(): VerifiedArtifact = ArtifactVerifier.verify(ArtifactRequest(
        Path.of(System.getProperty("theatron.exampleJar")),
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject), platform)
    private class Candidate(val lock: JsonObject, val graphs: MutableMap<String, JsonObject>)
    private fun candidate(artifact: VerifiedArtifact): Candidate {
        val manifest = artifact.manifest()
        val entries = manifest.getAsJsonArray("entries").associate { it.asJsonObject["id"].asString to it.asJsonObject }
        val compiled = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","display"],"nodes":[
          {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"display","input":"in"}],"inputs":[]},
          {"id":"display","entryId":"example:display","revision":1,"configuration":{"message":"Published"},"execution":[],"inputs":[]}
        ]}""").asJsonObject
        compiled.getAsJsonArray("nodes").forEach { it.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(it.asJsonObject["entryId"].asString))) }
        val lock = JsonParser.parseString("""{"protocol":1,"runtimeAbi":7,"dependencyLock":{"protocol":1,"target":"${platform.target}","roots":["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],"releases":[{"releaseId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","extensionId":"${artifact.id}","version":"${artifact.version}","artifactSha256":"${artifact.artifactSha256}","manifestSha256":"${artifact.manifestSha256}"}],"modules":[]},"resources":[]}""").asJsonObject
        lock.getAsJsonObject("dependencyLock").add("modules", manifest.getAsJsonArray("modules").deepCopy())
        val body = JsonObject().apply { addProperty("protocol", 1); add("compiled", compiled); addProperty("graphSha256", CanonicalJson.digest(compiled)) }
        return Candidate(lock, mutableMapOf("direct:component/story" to body)).also(::seal)
    }
    private fun seal(value: Candidate) {
        value.lock.remove("lockSha256"); value.lock.addProperty("lockSha256", CanonicalJson.digest(value.lock))
        value.graphs.values.forEach { it.addProperty("lockSha256", value.lock["lockSha256"].asString) }
    }
    private fun qualify(value: Candidate, artifact: VerifiedArtifact, resources: Map<ConfigurationReference, String> = emptyMap()) =
        PublicationQualification.qualify(value.lock, value.graphs, listOf(artifact), platform, artifact.contracts.toSet(), resources)

    @Test fun `retained invocation ignores unrelated frozen resources but still requires original code and graph bytes`() {
        val artifact = artifact(); val input = candidate(artifact)
        input.lock.getAsJsonArray("resources").add(JsonParser.parseString("""{"kind":"theatron:variable","key":"story:other-graph","sha256":"${"a".repeat(64)}"}"""))
        seal(input)
        val graph = input.graphs.values.single()
        val original = CanonicalJson.encode(input.lock)
        val qualified = RetainedPublicationQualification.qualify(input.lock, graph, listOf(artifact), platform, artifact.contracts.toSet()) {
            assertTrue(it.isEmpty()); emptyMap()
        }
        assertEquals(graph["compiled"], qualified); assertEquals(original, CanonicalJson.encode(input.lock))
        val corrupt = graph.deepCopy().apply { getAsJsonObject("compiled").addProperty("scope", "server") }
        assertThrows(IllegalArgumentException::class.java) {
            RetainedPublicationQualification.qualify(input.lock, corrupt, listOf(artifact), platform, artifact.contracts.toSet()) { emptyMap() }
        }
        input.lock.getAsJsonObject("dependencyLock").getAsJsonArray("releases")[0].asJsonObject.addProperty("artifactSha256", "b".repeat(64)); seal(input)
        assertThrows(AdmissionException::class.java) {
            RetainedPublicationQualification.qualify(input.lock, graph, listOf(artifact), platform, artifact.contracts.toSet()) { emptyMap() }
        }
    }

    @Test fun `retained local graph requires the original jar and manifest digests`() {
        val artifact = artifact()
        val input = candidate(artifact)
        val dependencies = input.lock.getAsJsonObject("dependencyLock")
        for (key in listOf("roots", "releases", "modules")) dependencies.add(key, JsonArray())
        val pin = JsonObject().apply {
            addProperty("origin", "local"); addProperty("id", artifact.id); addProperty("version", artifact.version)
            addProperty("artifactSha256", artifact.artifactSha256); addProperty("manifestSha256", artifact.manifestSha256)
        }
        input.lock.add("localExtensions", JsonArray().apply { add(pin) })
        seal(input)
        val graph = input.graphs.values.single()
        fun retained() = RetainedPublicationQualification.qualify(input.lock, graph, emptyList(), platform,
            artifact.contracts.toSet(), listOf(artifact)) { emptyMap() }
        assertEquals(graph["compiled"], retained())

        for (key in listOf("artifactSha256", "manifestSha256")) {
            val original = pin[key]
            pin.addProperty(key, "0".repeat(64))
            seal(input)
            assertThrows(IllegalArgumentException::class.java) { retained() }
            pin.add(key, original)
        }
    }

    @Test fun `exact verified closure qualifies without instantiating runtime entries and output is detached`() {
        val artifact = artifact(); val input = candidate(artifact)
        val result = qualify(input, artifact)
        input.graphs.clear(); input.lock.addProperty("runtimeAbi", 0)
        assertEquals(setOf("direct:component/story"), result.graphs().keys)
        val borrowed = result.graphs(); borrowed.values.first().addProperty("scope", "server")
        assertEquals("player", result.graphs().values.first()["scope"].asString)
    }
    @Test fun `a lock built for another runtime ABI is refused even though the standard names it`() {
        val artifact = artifact(); val input = candidate(artifact)
        input.lock.addProperty("runtimeAbi", 6); seal(input)
        assertEquals("publication.abi", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
    }
    @Test fun `artifact metadata code target and required module evidence cannot be substituted`() {
        val artifact = artifact()
        for ((field, value) in listOf("version" to "9.0.0", "artifactSha256" to "0".repeat(64), "manifestSha256" to "0".repeat(64))) {
            val input = candidate(artifact)
            input.lock.getAsJsonObject("dependencyLock").getAsJsonArray("releases")[0].asJsonObject.addProperty(field, value); seal(input)
            assertEquals("publication.artifacts", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
        }
        val input = candidate(artifact)
        assertThrows(AdmissionException::class.java) { PublicationQualification.qualify(input.lock, input.graphs, emptyList(), platform, artifact.contracts.toSet(), emptyMap()) }
        assertThrows(AdmissionException::class.java) { PublicationQualification.qualify(input.lock, input.graphs, listOf(artifact), platform, emptySet(), emptyMap()) }
        assertEquals("publication.target", assertThrows(AdmissionException::class.java) {
            PublicationQualification.qualify(input.lock, input.graphs, listOf(artifact), platform.copy(javaRelease = platform.javaRelease + 1), artifact.contracts.toSet(), emptyMap())
        }.code)
        input.lock.getAsJsonObject("dependencyLock").add("modules", JsonArray()); seal(input)
        assertEquals("publication.contracts", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
    }
    @Test fun `every graph must bind the common lock exact bytes and admitted entries`() {
        val artifact = artifact()
        val input = candidate(artifact)
        input.graphs.values.first().addProperty("lockSha256", "0".repeat(64))
        assertEquals("publication.lock-binding", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
        seal(input)
        val graph = input.graphs.values.first(); val compiled = graph.getAsJsonObject("compiled")
        compiled.getAsJsonArray("nodes")[1].asJsonObject.getAsJsonObject("configuration").addProperty("unexpected", true)
        assertThrows(IllegalArgumentException::class.java) { qualify(input, artifact) }
        graph.addProperty("graphSha256", CanonicalJson.digest(compiled))
        assertEquals("publication.graph", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
    }
    @Test fun `schema declared nested references require exact candidate module identities`() {
        val fixture = LifecycleFixture(manifestPatch = { manifest ->
            val display = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == "example:display" }.asJsonObject
            display.add("configuration", JsonParser.parseString("""{"root":"settings","nodes":[
              {"id":"settings","kind":"object","fields":[{"key":"message","schema":"text","required":true},{"key":"targets","schema":"targets","required":true}]},
              {"id":"text","kind":"string","maxLength":256},
              {"id":"targets","kind":"list","items":"choice","maxItems":8},
              {"id":"choice","kind":"choice","variants":[{"key":"variable","schema":"reference"},{"key":"text","schema":"text"}]},
              {"id":"reference","kind":"reference","target":"theatron:variable"}
            ]}"""))
            display.getAsJsonObject("presentation").add("controls", JsonArray())
        })
        try {
            val input = candidate(fixture.artifact); val graph = input.graphs.values.first()
            val config = graph.getAsJsonObject("compiled").getAsJsonArray("nodes")[1].asJsonObject.getAsJsonObject("configuration")
            config.add("targets", JsonParser.parseString("""[{"tag":"variable","value":{"kind":"theatron:variable","key":"story:score"}},{"tag":"variable","value":{"kind":"theatron:variable","key":"story:score"}},{"tag":"text","value":"ordinary text"}]"""))
            graph.addProperty("graphSha256", CanonicalJson.digest(graph["compiled"]))
            assertEquals("publication.resource-set", assertThrows(AdmissionException::class.java) { qualify(input, fixture.artifact) }.code)
            input.lock.getAsJsonArray("resources").add(JsonParser.parseString("""{"kind":"theatron:variable","key":"story:score","sha256":"${"a".repeat(64)}"}""")); seal(input)
            assertEquals("publication.resource-identity", assertThrows(AdmissionException::class.java) { qualify(input, fixture.artifact) }.code)
            val reference = ConfigurationReference("theatron:variable", "story:score")
            assertThrows(AdmissionException::class.java) { qualify(input, fixture.artifact, mapOf(reference to "b".repeat(64))) }
            assertEquals(input.lock["lockSha256"].asString, qualify(input, fixture.artifact, mapOf(reference to "a".repeat(64))).lockSha256)
            assertThrows(AdmissionException::class.java) {
                RetainedPublicationQualification.qualify(input.lock, graph, listOf(fixture.artifact), platform, fixture.artifact.contracts.toSet()) { mapOf(reference to "b".repeat(64)) }
            }
            assertEquals(graph["compiled"], RetainedPublicationQualification.qualify(input.lock, graph, listOf(fixture.artifact), platform, fixture.artifact.contracts.toSet()) { mapOf(reference to "a".repeat(64)) })
        } finally { fixture.host.close() }
    }
    @Test fun `unreferenced frozen resources and publication graph bounds refuse`() {
        val artifact = artifact(); val input = candidate(artifact)
        input.lock.getAsJsonArray("resources").add(JsonParser.parseString("""{"kind":"theatron:variable","key":"story:score","sha256":"${"a".repeat(64)}"}""")); seal(input)
        assertEquals("publication.resource-set", assertThrows(AdmissionException::class.java) { qualify(input, artifact) }.code)
        val generated = candidate(artifact); val generatedGraph = generated.graphs.values.first(); generated.graphs.clear()
        repeat(33) { generated.graphs["module:gameplay/$it"] = generatedGraph }
        assertEquals(33, qualify(generated, artifact).graphs().size)
        val oversized = candidate(artifact); val graph = oversized.graphs.values.first()
        repeat(33) { oversized.graphs["graph$it"] = graph }
        assertEquals("publication.graph-limit", assertThrows(AdmissionException::class.java) { qualify(oversized, artifact) }.code)
    }
}
