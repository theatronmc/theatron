package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.audience.AudienceExtensionContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.apeyron.theatron.extensions.standard.CanonicalJson
import java.io.ByteArrayOutputStream
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import java.util.zip.ZipEntry
import java.security.MessageDigest
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer

internal class TestScheduler : HostScheduler {
    private data class Task(val tick: Long, val action: Runnable)
    private val owner = Thread.currentThread()
    private val queue = mutableListOf<Task>()
    private var tick = 0L
    override fun isServerThread() = Thread.currentThread() === owner
    override fun execute(task: Runnable) { synchronized(queue) { queue.add(Task(tick, task)) } }
    override fun later(ticks: Long, task: Runnable): AutoCloseable {
        assertServerThread(); require(ticks > 0)
        val scheduled = Task(tick + ticks, task)
        queue.add(scheduled)
        return AutoCloseable { assertServerThread(); queue.remove(scheduled) }
    }
    val pending get() = queue.size
    fun advance(ticks: Int = 1) {
        assertServerThread()
        repeat(ticks) {
            tick++
            var budget = 10000
            while (true) {
                check(--budget > 0) { "Unbounded test scheduler work" }
                val next = synchronized(queue) { queue.filter { it.tick <= tick }.minByOrNull { it.tick }?.also(queue::remove) } ?: break
                next.action.run()
            }
        }
    }
}

internal class LifecycleFixture(overrideEntry: Pair<String, RegisteredEntry>? = null, limits: HostLimits = HostLimits(), manifestPatch: ((JsonObject) -> Unit)? = null, configureBindings: ((ModuleBindings) -> Unit)? = null) {
    val scheduler = TestScheduler()
    val diagnostics = mutableListOf<RuntimeDiagnostic>()
    val bindings = ModuleBindings(scheduler)
    val listeners = linkedSetOf<BiConsumer<UUID, String>>()
    val messages = mutableListOf<String>()
    val displays = linkedSetOf<UUID>()
    var displayCloses = 0
    val flowKey = ContractKey("theatron:flow", "1.0.0", FlowExtensionContract::class.java)
    val audienceKey = ContractKey("theatron:audience", "1.0.0", AudienceExtensionContract::class.java)
    val artifact: VerifiedArtifact
    val descriptors: Map<String, JsonObject>
    val host: GenerationHost
    init {
        bindings.provide(flowKey, object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>): Registration {
                listeners.add(listener); return Registration { listeners.remove(listener) }
            }
            override fun message(playerId: UUID, message: String) { messages.add(message) }
        })
        bindings.provide(audienceKey, object : AudienceExtensionContract {
            override fun display(playerId: UUID, message: String): Registration {
                check(displays.add(playerId))
                return Registration { check(displays.remove(playerId)); displayCloses++ }
            }
        })
        configureBindings?.invoke(bindings)
        val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
        val source = Path.of(System.getProperty("theatron.exampleJar"))
        val platform = HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt())
        artifact = if (manifestPatch == null) ArtifactVerifier.verify(ArtifactRequest(source, release), platform)
            else modifiedArtifact(source, release, platform, manifestPatch)
        descriptors = artifact.manifest().getAsJsonArray("entries").associate { it.asJsonObject["id"].asString to it.asJsonObject }
        val loaded = ExtensionLoader.load(listOf(artifact), bindings.available()).single()
        val selected = if (overrideEntry == null) loaded else LoadedExtension(artifact, loaded.entries + overrideEntry, loaded.runtime)
        host = GenerationHost(1, listOf(selected), scheduler, bindings, diagnostics::add, limits)
    }
    fun emit(player: UUID, name: String = "Jason") = listeners.toList().forEach { it.accept(player, name) }
}

/** Derived, fully rehashed test JAR: production admission still verifies the actual bytes. */
private fun modifiedArtifact(source: Path, release: JsonObject, platform: HostPlatform, patch: (JsonObject) -> Unit): VerifiedArtifact {
    val bytes = ByteArrayOutputStream()
    ZipOutputStream(bytes).use { output ->
        ZipInputStream(Files.newInputStream(source)).use { input ->
            while (true) {
                val entry = input.nextEntry ?: break
                var content = input.readAllBytes()
                if (entry.name == "extension.json") {
                    val manifest = JsonParser.parseString(String(content, Charsets.UTF_8)).asJsonObject
                    patch(manifest)
                    content = CanonicalJson.encode(manifest).toByteArray(Charsets.UTF_8)
                    release.addProperty("manifestSha256", CanonicalJson.digest(manifest))
                }
                output.putNextEntry(ZipEntry(entry.name)); output.write(content); output.closeEntry()
            }
        }
    }
    release.addProperty("artifactSha256", MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()).joinToString("") { "%02x".format(it) })
    val file = Files.createTempFile("theatron-output-fixture-", ".jar")
    try { Files.write(file, bytes.toByteArray()); return ArtifactVerifier.verify(ArtifactRequest(file, release), platform) }
    finally { Files.deleteIfExists(file) }
}
