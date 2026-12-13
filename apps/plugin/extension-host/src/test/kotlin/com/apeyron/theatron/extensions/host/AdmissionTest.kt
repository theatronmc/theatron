package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.ByteArrayOutputStream
import java.nio.file.FileSystemException
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class AdmissionTest {
    @TempDir lateinit var directory: Path
    private val platform = HostPlatform("paper-1.21.4", 21)
    private val contracts = setOf(ContractVersion("theatron:flow", "1.0.0"), ContractVersion("theatron:audience", "1.0.0"))
    private fun manifest() = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"), "manifest-v1.json"))).asJsonObject
    private fun hash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    private fun request(definition: JsonObject = manifest(), extras: Map<String, ByteArray> = emptyMap(), manifestBytes: ByteArray = CanonicalJson.encode(definition).toByteArray()): ArtifactRequest {
        val output = ByteArrayOutputStream()
        ZipOutputStream(output).use { zip ->
            (mapOf("extension.json" to manifestBytes,
                "theatron-extension-runtime.json" to "{\"protocol\":${com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI},\"runtimeClass\":\"example.Runtime\"}".toByteArray(),
                "example/Runtime.class" to byteArrayOf(0xca.toByte(), 0xfe.toByte(), 0xba.toByte(), 0xbe.toByte(), 0, 0, 0, 65)) + extras).forEach { (name, bytes) ->
                zip.putNextEntry(ZipEntry(name)); zip.write(bytes); zip.closeEntry()
            }
        }
        val bytes = output.toByteArray()
        val path = Files.createTempFile(directory, "extension-", ".jar")
        Files.write(path, bytes)
        val release = JsonObject().apply {
            addProperty("protocol", 1)
            add("extension", JsonObject().apply { addProperty("id", definition["id"].asString); addProperty("version", definition["version"].asString) })
            addProperty("target", platform.target)
            addProperty("manifestSha256", CanonicalJson.digest(definition))
            addProperty("artifactSha256", hash(bytes))
            add("provenance", JsonObject().apply { addProperty("publisher", "demo:publisher"); addProperty("sourceRevision", "a".repeat(40)) })
        }
        return ArtifactRequest(path, release)
    }
    private fun verify(request: ArtifactRequest) = ArtifactVerifier.verify(request, platform)
    private fun rejects(code: String, action: () -> Unit) {
        assertEquals(code, assertThrows(AdmissionException::class.java, action).code)
    }
    private fun definition(id: String, dependency: String? = null, version: String = "1.0.0"): JsonObject = manifest().apply {
        addProperty("id", "demo:$id")
        addProperty("version", version)
        getAsJsonArray("entries").forEach { it.asJsonObject.addProperty("id", "demo:${id}_${it.asJsonObject["id"].asString.substringAfter(':')}") }
        if (dependency != null) add("dependencies", JsonArray().apply { add(JsonObject().apply {
            addProperty("id", "demo:$dependency"); addProperty("version", "1.0.0")
        }) })
    }

    @Test fun `verified bytes and metadata survive caller mutation and path replacement`() {
        val request = request()
        val artifact = verify(request)
        val original = artifact.resource("extension.json")!!
        Files.writeString(request.path, "replaced after verification")
        request.admittedRelease.addProperty("artifactSha256", "0".repeat(64))
        artifact.manifest().addProperty("id", "changed:identity")
        artifact.resource("extension.json")!!.fill(0)
        assertEquals("demo:welcome", artifact.manifest()["id"].asString)
        assertArrayEquals(original, artifact.resource("extension.json"))
        assertEquals(listOf("demo:welcome"), ActivationPlan.resolve(listOf(artifact), contracts).map { it.id })
    }

    @Test fun `a local jar is verified without a release and its digests are computed here`() {
        val request = request()
        val local = ArtifactVerifier.verifyLocal(request.path, platform)
        assertEquals(hash(Files.readAllBytes(request.path)), local.artifactSha256)
        assertEquals(CanonicalJson.digest(manifest()), local.manifestSha256)
        assertEquals(verify(request).manifestSha256, local.manifestSha256)
        assertEquals("demo:welcome", local.id)
    }
    @Test fun `a local jar must declare the target and obey the archive rules`() {
        rejects("target.unsupported") { ArtifactVerifier.verifyLocal(request().path, HostPlatform("paper-1.21.8", 21)) }
        rejects("archive.shared-class") { ArtifactVerifier.verifyLocal(request(extras = mapOf("kotlin/KotlinVersion.class" to byteArrayOf())).path, platform) }
        rejects("manifest.invalid") { ArtifactVerifier.verifyLocal(request(manifest().apply { addProperty("extra", true) }).path, platform) }
        val link = directory.resolve("local-link.jar")
        assumeTrue(symlink(link, request().path), "Symbolic links need Developer Mode or admin rights on Windows")
        rejects("artifact.invalid") { ArtifactVerifier.verifyLocal(link, platform) }
        rejects("artifact.limit") {
            val oversized = directory.resolve("oversized.jar")
            Files.newOutputStream(oversized).use { output -> repeat(33) { output.write(ByteArray(1024 * 1024)) } }
            ArtifactVerifier.verifyLocal(oversized, platform)
        }
    }
    @Test fun `external extensions satisfy dependencies without being ordered or loaded`() {
        val a = verify(request(definition("a", "b")))
        val b = verify(request(definition("b")))
        assertEquals(listOf("demo:a"), ActivationPlan.resolve(listOf(a), contracts, listOf(b)).map { it.id })
        rejects("dependency.missing") { ActivationPlan.resolve(listOf(a), contracts, emptyList()) }
        rejects("dependency.version") { ActivationPlan.resolve(listOf(a), contracts, listOf(verify(request(definition("b", version = "2.0.0"))))) }
    }

    @Test fun `wrong digest cannot be admitted`() {
        val request = request()
        request.admittedRelease.addProperty("artifactSha256", "0".repeat(64))
        rejects("artifact.digest") { verify(request) }
    }
    @Test fun `release binding and target are mandatory`() {
        val request = request()
        request.admittedRelease.addProperty("manifestSha256", "0".repeat(64))
        rejects("release.invalid") { verify(request) }
        val wrongTarget = request()
        rejects("target.unsupported") { ArtifactVerifier.verify(wrongTarget, HostPlatform("paper-26.2", 25)) }
        wrongTarget.admittedRelease.addProperty("protocol", 99)
        rejects("release.invalid") { verify(wrongTarget) }
    }
    @Test fun `noncanonical duplicate key and malformed UTF8 manifests are rejected`() {
        for (bytes in listOf(
            (CanonicalJson.encode(manifest()) + "\n").toByteArray(),
            "{\"protocol\":1,\"protocol\":1}".toByteArray(),
            byteArrayOf(0xc3.toByte(), 0x28),
        )) rejects("manifest.canonical") { verify(request(manifestBytes = bytes)) }
    }
    @Test fun `unsupported protocol and invalid manifest cannot be admitted`() {
        rejects("manifest.invalid") { verify(request(manifest().apply { addProperty("protocol", 99) })) }
        rejects("manifest.invalid") { verify(request(manifest().apply { addProperty("extra", true) })) }
    }
    @Test fun `shared classes roles and paths cannot hide in archive`() {
        for ((path, code) in listOf(
            "kotlin/KotlinVersion.class" to "archive.shared-class",
            "com/apeyron/theatron/extensions/host/ActivationPlan.class" to "archive.shared-class",
            "com/apeyron/theatron/api/Capability.class" to "archive.shared-class",
            "META-INF/versions/21/kotlin/KotlinVersion.class" to "archive.multirelease",
            "plugin.yml" to "archive.role",
            "theatron-module.yml" to "archive.role",
            "../outside" to "archive.path",
            "/absolute" to "archive.path",
            "a\\b" to "archive.path",
        )) rejects(code) { verify(request(extras = mapOf(path to byteArrayOf()))) }
    }
    @Test fun `class bytecode must be supported and not preview`() {
        fun header(minor: Int, major: Int) = byteArrayOf(0xca.toByte(), 0xfe.toByte(), 0xba.toByte(), 0xbe.toByte(), (minor shr 8).toByte(), minor.toByte(), (major shr 8).toByte(), major.toByte())
        for (bytes in listOf(byteArrayOf(1), header(0, 69), header(65535, 65))) {
            rejects("archive.bytecode") { verify(request(extras = mapOf("demo/Future.class" to bytes))) }
        }
    }
    @Test fun `compressed expansion is bounded`() {
        rejects("archive.entry-limit") { verify(request(extras = mapOf("bomb" to ByteArray(ArtifactArchive.MAX_ENTRY_BYTES + 1)))) }
        rejects("archive.expanded-limit") { verify(request(extras = (1..9).associate { "part$it" to ByteArray(ArtifactArchive.MAX_ENTRY_BYTES) })) }
        rejects("archive.entries") { verify(request(extras = (1..ArtifactArchive.MAX_ENTRIES).associate { "part$it" to byteArrayOf() })) }
    }
    @Test fun `duplicate local zip names are rejected even when central names differ`() {
        val request = request(extras = mapOf("one" to byteArrayOf(), "two" to byteArrayOf()))
        val bytes = Files.readAllBytes(request.path)
        // ZipOutputStream prevents duplicates; corrupt the second same-length name in both headers.
        for (i in 0..bytes.size - 3) if (bytes[i] == 't'.code.toByte() && bytes[i + 1] == 'w'.code.toByte() && bytes[i + 2] == 'o'.code.toByte()) {
            bytes[i] = 'o'.code.toByte(); bytes[i + 1] = 'n'.code.toByte(); bytes[i + 2] = 'e'.code.toByte()
        }
        Files.write(request.path, bytes)
        request.admittedRelease.addProperty("artifactSha256", hash(bytes))
        rejects("archive.duplicate") { verify(request) }
    }
    @Test fun `symlinked artifacts are rejected`() {
        val request = request()
        val link = directory.resolve("link.jar")
        assumeTrue(symlink(link, request.path), "Symbolic links need Developer Mode or admin rights on Windows")
        rejects("artifact.invalid") { verify(ArtifactRequest(link, request.admittedRelease)) }
    }
    @Test fun `oversized raw artifacts are rejected`() {
        val request = request()
        Files.newOutputStream(request.path).use { output -> repeat(33) { output.write(ByteArray(1024 * 1024)) } }
        rejects("artifact.limit") { verify(request) }
    }
    /** Windows creates symbolic links only with Developer Mode or admin rights; any other failure still fails. */
    private fun symlink(link: Path, target: Path): Boolean = try {
        Files.createSymbolicLink(link, target)
        true
    } catch (unsupported: UnsupportedOperationException) {
        false
    } catch (refused: FileSystemException) {
        if (refused.javaClass != FileSystemException::class.java || !System.getProperty("os.name").startsWith("Windows")) throw refused
        false
    }
    @Test fun `missing wrong-version and cyclic dependencies reject whole plan`() {
        val a = verify(request(definition("a", "b")))
        rejects("dependency.missing") { ActivationPlan.resolve(listOf(a), contracts) }
        val wrongB = verify(request(definition("b", version = "2.0.0")))
        rejects("dependency.version") { ActivationPlan.resolve(listOf(a, wrongB), contracts) }
        val cycleB = verify(request(definition("b", "a")))
        rejects("dependency.cycle") { ActivationPlan.resolve(listOf(a, cycleB), contracts) }
    }
    @Test fun `duplicate extension and entry identities reject whole plan`() {
        val a = verify(request())
        rejects("extension.duplicate") { ActivationPlan.resolve(listOf(a, a), contracts) }
        val b = verify(request(manifest().apply { addProperty("id", "demo:other") }))
        rejects("entry.duplicate") { ActivationPlan.resolve(listOf(a, b), contracts) }
    }
    @Test fun `contracts require an available version of the same major, not older`() {
        val a = verify(request())
        rejects("contract.unavailable") { ActivationPlan.resolve(listOf(a), emptySet()) }
        rejects("contract.unavailable") { ActivationPlan.resolve(listOf(a), setOf(ContractVersion("theatron:flow", "2.0.0"))) }
        rejects("contract.unavailable") { ActivationPlan.resolve(listOf(a), setOf(ContractVersion("theatron:flow", "0.9.0"), ContractVersion("theatron:audience", "1.0.0"))) }
        assertEquals(listOf(a), ActivationPlan.resolve(listOf(a), setOf(ContractVersion("theatron:flow", "1.3.0"), ContractVersion("theatron:audience", "1.0.1"))))
    }
    @Test fun `a provided contract serves pins of its major up to its own version`() {
        val provided = ContractVersion("theatron:item-events", "4.5.0")
        assertTrue(provided.serves("theatron:item-events", "4.4.0"))
        assertTrue(provided.serves("theatron:item-events", "4.5.0"))
        assertFalse(provided.serves("theatron:item-events", "4.5.1"))
        assertFalse(provided.serves("theatron:item-events", "3.9.0"))
        assertFalse(provided.serves("theatron:item-events", "5.0.0"))
        assertFalse(provided.serves("theatron:other", "4.4.0"))
        assertTrue(ContractVersion("x:y", "0.3.2").serves("x:y", "0.3.0"))
        assertFalse(ContractVersion("x:y", "0.4.0").serves("x:y", "0.3.0"))
        assertFalse(ContractVersion("x:y", "0.0.2").serves("x:y", "0.0.1"))
        assertFalse(ContractVersion("x:y", "latest").serves("x:y", "1.0.0"))
    }
    @Test fun `dependency order is deterministic independent of discovery order`() {
        val a = verify(request(definition("a", "b")))
        val b = verify(request(definition("b")))
        val c = verify(request(definition("c")))
        assertEquals(listOf("demo:b", "demo:a", "demo:c"), ActivationPlan.resolve(listOf(c, a, b), contracts).map { it.id })
        assertEquals(ActivationPlan.resolve(listOf(c, a, b), contracts), ActivationPlan.resolve(listOf(b, c, a), contracts))
        rejects("plan.limit") { ActivationPlan.resolve(List(129) { a }, contracts) }
    }
    @Test fun `built Kotlin example passes real archive admission`() {
        val path = Path.of(System.getProperty("theatron.exampleJar"))
        val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
        val host = HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt())
        val plan = ArtifactAdmission.prepare(listOf(ArtifactRequest(path, release)), host, contracts)
        assertEquals("example:welcome", plan.single().id)
        assertNotNull(plan.single().resource("com/apeyron/theatron/extensions/example/WelcomeBlueprint.class"))
        assertTrue(plan.single().resourceNames().none { it.startsWith("kotlin/") })
    }
    @Test fun `complete installation bounds aggregate expanded bytes before activation`() {
        val extras = (1..6).associate { "part$it" to ByteArray(ArtifactArchive.MAX_ENTRY_BYTES) }
        val requests = listOf("a", "b", "c").map { request(definition(it), extras) }
        rejects("plan.byte-limit") { ArtifactAdmission.prepare(requests, platform, contracts) }
        rejects("plan.limit") { ArtifactAdmission.prepare(List(129) { requests[0] }, platform, contracts) }
    }

    @Test fun `runtime metadata must be canonical exact and point inside its own jar`() {
        for ((descriptor, code) in listOf(
            "{\"protocol\":1,\"runtimeClass\":\"example.Runtime\"}" to "runtime.invalid",
            "{\"protocol\":2,\"runtimeClass\":\"example.Runtime\"}" to "runtime.invalid",
            "{\"protocol\":3,\"runtimeClass\":\"example.Runtime\"}" to "runtime.invalid",
            "{\"protocol\":${com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI},\"runtimeClass\":\"example.Missing\"}" to "runtime.missing-class",
            "{\"protocol\":\"1\",\"runtimeClass\":\"example.Runtime\"}" to "runtime.invalid",
            "{\"blueprintClass\":\"example.Runtime\",\"protocol\":1}" to "runtime.invalid",
            "{\"protocol\":${com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI},\"runtimeClass\":\"../Runtime\"}" to "runtime.invalid",
        )) rejects(code) { verify(request(extras = mapOf("theatron-extension-runtime.json" to descriptor.toByteArray()))) }
    }

}
