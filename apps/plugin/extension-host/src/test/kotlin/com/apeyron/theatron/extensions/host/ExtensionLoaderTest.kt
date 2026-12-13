package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.Registration
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer
import javax.tools.ToolProvider
import kotlin.coroutines.*

class ExtensionLoaderTest {
    @TempDir lateinit var directory: Path
    private val contracts = setOf(ContractVersion("theatron:flow", "1.0.0"), ContractVersion("theatron:audience", "1.0.0"))
    private fun built(): VerifiedArtifact {
        val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
        return ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.exampleJar")), release),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
    }
    private fun rejects(code: String, action: () -> Unit) =
        assertEquals(code, assertThrows(AdmissionException::class.java, action).code)

    @Test fun `real isolated example links host-owned API and executes typed condition value action`() {
        val loaded = ExtensionLoader.load(listOf(built()), contracts).single()
        assertEquals(6, loaded.entries.size)
        val event = loaded.entries.getValue("example:arrival") as RegisteredEntry.Event
        assertNotEquals(RuntimeExtension::class.java.classLoader, event.executor.javaClass.classLoader)
        val observed = mutableListOf<EventOccurrence>()
        val messages = mutableListOf<String>()
        val player = UUID.randomUUID()
        var eventListener: BiConsumer<UUID, String>? = null
        val flow = object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>): Registration {
                eventListener = listener
                return Registration { eventListener = null }
            }
            override fun message(playerId: UUID, message: String) {
                assertEquals(player, playerId); messages.add(message)
            }
        }
        val services = object : ModuleContracts {
            override fun <T : Any> require(key: ContractKey<T>): T {
                assertEquals("theatron:flow", key.id)
                assertSame(FlowExtensionContract::class.java, key.type)
                return key.type.cast(flow)
            }
        }
        val subscription = event.executor.subscribe(object : SubscriptionContext {
            override val generation = 7L
            override fun configuration() = JsonObject()
            override val contracts = services
        }, observed::add)
        eventListener!!.accept(player, "Jason")
        val contextValues = observed.single().values.toMutableMap()
        val context = object : ExecutionContext {
            override val reads = object : ReadOnlyModuleContracts {
                override fun <T : ReadOnlyModuleContract> require(key: ContractKey<T>): T = error("No read contract in this fixture")
            }
            override val playerId = player
            override val generation = 7L
            override val values: Map<String, EntryValue> = contextValues
            override val contracts = services
            override fun configuration() = JsonObject()
            override fun own(resource: AutoCloseable) = error("Action must not acquire managed resources")
            override fun emit(output: String, values: Map<String, EntryValue>) = error("Action must not emit branches")
            override suspend fun pauseTicks(ticks: Long) = error("Action must not delay")
            override suspend fun <T> awaitCompletion(completion: java.util.concurrent.CompletionStage<T>): T = error("Action must not await")
        }
        val condition = loaded.entries.getValue("example:named_player") as RegisteredEntry.Condition
        assertTrue(condition.executor.evaluate(context))
        val value = loaded.entries.getValue("example:welcome_text") as RegisteredEntry.Value
        contextValues["example:welcome_text"] = value.executor.evaluate(context)
        val action = loaded.entries.getValue("example:message") as RegisteredEntry.Action
        var outcome: Result<ExecutionOutcome>? = null
        suspend { action.executor.execute(context) }.startCoroutine(object : Continuation<ExecutionOutcome> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(result: Result<ExecutionOutcome>) { outcome = result }
        })
        assertEquals(ExecutionOutcome.Completed("out"), outcome!!.getOrThrow())
        assertEquals(listOf("Welcome, Jason!"), messages)
        subscription.close()
        assertNull(eventListener)
    }

    @Test fun `registration must match manifest exactly and then close`() {
        val registration = RuntimeRegistration(built())
        rejects("registration.mismatch") { registration.condition("example:message") { true } }
        rejects("registration.mismatch") { registration.action("other:undeclared") { ExecutionOutcome.Completed("out") } }
        registration.action("example:message") { ExecutionOutcome.Completed("out") }
        rejects("registration.duplicate") { registration.action("example:message") { ExecutionOutcome.Completed("out") } }
        rejects("registration.incomplete") { registration.seal() }
        rejects("registration.closed") { registration.event("example:arrival") { _, _ -> AutoCloseable {} } }
    }

    private fun compiled(source: String): VerifiedArtifact {
        val sourceFile = directory.resolve("BadRuntime.java")
        Files.writeString(sourceFile, source)
        val sdk = Path.of(RuntimeExtension::class.java.protectionDomain.codeSource.location.toURI()).toString()
        val result = ToolProvider.getSystemJavaCompiler().run(null, null, null, "-classpath", sdk, "-d", directory.toString(), sourceFile.toString())
        assertEquals(0, result)
        val original = built()
        val bytes = Files.readAllBytes(directory.resolve("bad/BadRuntime.class"))
        return VerifiedArtifact(original.id, original.version, "bad.BadRuntime", original.artifactSha256, original.manifestSha256,
            original.manifest(), mapOf("bad/BadRuntime.class" to bytes), original.dependencies, original.contracts, original.entryIds, original.platform)
    }
    @Test fun `entrypoint type and constructor are checked before initialization`() {
        val invalid = compiled("package bad; public class BadRuntime { static { throwIfCalled(); } static void throwIfCalled() { throw new AssertionError(\"must not initialize\"); } }")
        rejects("runtime.type") { ExtensionLoader.load(listOf(invalid), contracts) }
    }
    @Test fun `runtime without a public no-arg constructor cannot load`() {
        val invalid = compiled("package bad; import com.apeyron.theatron.extensions.sdk.runtime.*; public class BadRuntime implements RuntimeExtension { public BadRuntime(int n) {} public void register(EntryRegistrar entries) {} }")
        rejects("runtime.type") { ExtensionLoader.load(listOf(invalid), contracts) }
    }
    @Test fun `runtime registration failure is attributed`() {
        val invalid = compiled("package bad; import com.apeyron.theatron.extensions.sdk.runtime.*; public class BadRuntime implements RuntimeExtension { public void register(EntryRegistrar entries) { throw new IllegalStateException(\"broken executor\"); } }")
        rejects("runtime.registration") { ExtensionLoader.load(listOf(invalid), contracts) }
    }
    @Test fun `classloader reads resources from verified bytes after the original file disappears`() {
        val artifact = built()
        val loader = VerifiedClassLoader(artifact, RuntimeExtension::class.java.classLoader)
        assertSame(RuntimeExtension::class.java, loader.loadClass(RuntimeExtension::class.java.name))
        assertArrayEquals(artifact.resource("extension.json"), loader.getResource("extension.json")!!.openStream().use { it.readAllBytes() })
        assertThrows(ClassNotFoundException::class.java) { loader.loadClass("undeclared.peer.Secret") }
    }
    @Test fun `complete set type preflight happens before any runtime initializer`() {
        val marker = "theatron.test.extension.initialized"
        System.clearProperty(marker)
        try {
            val first = compiled("package bad; import com.apeyron.theatron.extensions.sdk.runtime.*; public class BadRuntime implements RuntimeExtension { static { System.setProperty(\"$marker\", \"yes\"); } public void register(EntryRegistrar entries) {} }")
            val manifest = first.manifest().apply {
                addProperty("id", "example:aaa")
                getAsJsonArray("entries").forEach { it.asJsonObject.addProperty("id", it.asJsonObject["id"].asString + "_first") }
            }
            val earlier = VerifiedArtifact("example:aaa", first.version, first.runtimeClass, first.artifactSha256,
                first.manifestSha256, manifest, mapOf("bad/BadRuntime.class" to first.resource("bad/BadRuntime.class")!!),
                first.dependencies, first.contracts, manifest.getAsJsonArray("entries").map { it.asJsonObject["id"].asString }.toSet(), first.platform)
            val invalid = compiled("package bad; public class BadRuntime {}")
            rejects("runtime.type") { ExtensionLoader.load(listOf(earlier, invalid), contracts) }
            assertNull(System.getProperty(marker))
        } finally { System.clearProperty(marker) }
    }

}
