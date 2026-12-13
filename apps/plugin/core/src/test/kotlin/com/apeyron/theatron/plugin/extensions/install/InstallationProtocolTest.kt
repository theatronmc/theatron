package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

internal class InstallationProtocolTest {
    @Test fun transportAcceptsWhitespaceButRejectsAmbiguityAndUnboundedNumbers() {
        assertEquals(1, InstallationJson.parse(" { \"x\" : 1 } ".toByteArray())["x"].asInt)
        val malformed = listOf("{\"x\":1,\"x\":2}", "{\"x\":1} {}", "{'x':1}", "{\"x\":NaN}",
            "{\"x\":1e999999999}", "{\"x\":1e-999999999}", "{\"x\":0.5}", "{\"x\":9007199254740992}",
            "{\"x\":\"\\ud800\"}", "{\"x\":" + "[".repeat(40) + "0" + "]".repeat(40) + "}")
        malformed.forEach { input -> assertThrows(Exception::class.java, { InstallationJson.parse(input.toByteArray()) }, input.take(80)) }
        assertThrows(Exception::class.java) { InstallationJson.parse(byteArrayOf(123, 34, 120, 34, 58, 34, -1, 34, 125)) }
        assertThrows(Exception::class.java) { InstallationJson.parse(ByteArray(CanonicalJson.MAX_BYTES + 1)) }
    }

    @Test fun exactDesiredIdentityAndExplicitEmptyRemoval() {
        val response = InstallationProtocol.desired(fixture())
        assertEquals(2, response.desired!!.generation)
        assertEquals(1, response.desired.releases.size)
        assertEquals("theatron:flow", response.desired.modules.single().id)
        assertNull(response.blockedReason)
        val empty = fixture()
        val lock = empty.getAsJsonObject("desired").getAsJsonObject("lock")
        listOf("roots", "releases", "modules").forEach { lock.add(it, com.google.gson.JsonArray()) }
        reseal(empty)
        assertTrue(InstallationProtocol.desired(empty).desired!!.releases.isEmpty())
        assertNull(InstallationProtocol.desired(JsonParser.parseString("{\"desired\":null,\"blockedReason\":null}").asJsonObject).desired)
    }

    @Test fun mutatedDigestDuplicateIdentityUnknownFieldsAndCoercionsAreRejected() {
        val mutations: List<(JsonObject) -> Unit> = listOf(
            { it.getAsJsonObject("desired").addProperty("lockDigest", "0".repeat(64)) },
            { it.getAsJsonObject("desired").addProperty("generation", "2") },
            { it.addProperty("unexpected", true) },
            { val releases = it.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("releases"); releases.add(releases[0].deepCopy()); reseal(it) },
            { it.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("roots").add("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"); reseal(it) },
            { it.getAsJsonObject("desired").getAsJsonObject("lock").getAsJsonArray("modules")[0].asJsonObject.addProperty("version", "latest"); reseal(it) },
        )
        mutations.forEach { mutate -> val input = fixture(); mutate(input); assertThrows(Exception::class.java) { InstallationProtocol.desired(input) } }
    }

    @Test fun blockedLockRemainsInspectableAndGrantCannotChangeItsIdentity() {
        val input = fixture().apply { addProperty("blockedReason", "release_unavailable") }
        assertEquals("release_unavailable", InstallationProtocol.desired(input).blockedReason)
        val desired = InstallationProtocol.desired(input).desired!!
        val pin = desired.releases.single()
        val release = JsonParser.parseString("""{"protocol":1,"extension":{"id":"example:welcome","version":"1.0.0"},"target":"paper-1.21.4","manifestSha256":"${pin.manifestSha256}","artifactSha256":"${pin.artifactSha256}","provenance":{"publisher":"example:team","sourceRevision":"${"a".repeat(40)}"}}""").asJsonObject
        val grant = JsonObject().apply { addProperty("url", "https://storage.example/private?signature=short"); addProperty("expiresInSeconds", 60); addProperty("size", 100); add("release", release) }
        assertEquals(100, InstallationProtocol.grant(grant, desired, pin).size)
        release.addProperty("artifactSha256", "0".repeat(64))
        assertThrows(Exception::class.java) { InstallationProtocol.grant(grant, desired, pin) }
    }

    companion object {
        const val SESSION = "12345678-1234-4234-8234-123456789012"
        fun fixture(): JsonObject {
            val input = JsonParser.parseString("""{"desired":{"generation":2,"lockDigest":"placeholder","requestedAt":"2026-09-05T00:00:00.000Z","lock":{"protocol":1,"target":"paper-1.21.4","roots":["$SESSION"],"releases":[{"releaseId":"$SESSION","extensionId":"example:welcome","version":"1.0.0","manifestSha256":"${"a".repeat(64)}","artifactSha256":"${"b".repeat(64)}"}],"modules":[{"id":"theatron:flow","version":"1.0.0"}]}},"blockedReason":null}""").asJsonObject
            reseal(input)
            return input
        }
        fun reseal(input: JsonObject) { input.getAsJsonObject("desired").apply { addProperty("lockDigest", CanonicalJson.digest(get("lock"))) } }
    }
}
