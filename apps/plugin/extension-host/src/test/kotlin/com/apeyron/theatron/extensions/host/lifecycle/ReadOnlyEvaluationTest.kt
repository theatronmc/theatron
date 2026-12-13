package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID
import java.util.concurrent.CompletionStage
import java.util.concurrent.atomic.AtomicReference

class ReadOnlyEvaluationTest {
    interface Values : ReadOnlyModuleContract { fun read(player: UUID?): String }
    interface OtherValues : ReadOnlyModuleContract { fun read(player: UUID?): String }
    interface ResourceRead : ReadOnlyModuleContract { fun read(): AutoCloseable }
    interface OpaqueRead : ReadOnlyModuleContract { fun read(): Any }
    interface AsyncRead : ReadOnlyModuleContract { fun read(): CompletionStage<String> }
    private val key = ContractKey("fixture:values", "1.0.0", Values::class.java)
    private val player = UUID.randomUUID()
    private val values = mapOf("example:player_name" to EntryValue.StringValue("Player"))
    private fun fixture(executor: ValueExecutor, provider: Values, declared: Boolean = true) = LifecycleFixture(
        overrideEntry = "example:welcome_text" to RegisteredEntry.Value("example:welcome_text", executor),
        manifestPatch = { if (declared) it.getAsJsonArray("modules").add(JsonParser.parseString("""{"id":"fixture:values","version":"1.0.0"}""")) },
        configureBindings = { it.provide(key, provider) },
    )
    private fun read(f: LifecycleFixture) = f.host.value("example:welcome_text", player, JsonObject(), values)

    @Test fun `reads resolve current values and expire every borrowed handle after evaluation`() {
        var current = "First"; var reads = 0
        lateinit var borrowed: Values; lateinit var context: EvaluationContext
        val f = fixture(ValueExecutor {
            context = it; borrowed = it.reads.require(key); EntryValue.StringValue(borrowed.read(it.playerId))
        }, object : Values { override fun read(player: UUID?): String { assertEquals(this@ReadOnlyEvaluationTest.player, player); reads++; return current } })
        try {
            assertEquals(EntryValue.StringValue("First"), read(f))
            assertThrows(IllegalStateException::class.java) { borrowed.read(player) }
            assertThrows(IllegalStateException::class.java) { context.reads.require(key) }
            current = "Second"; assertEquals(EntryValue.StringValue("Second"), read(f)); assertEquals(2, reads)
            assertTrue(f.diagnostics.isEmpty()); assertEquals(0, f.scheduler.pending)
        } finally { f.host.close() }
    }
    @Test fun `failed evaluators expire handles and do not poison later evaluations`() {
        lateinit var borrowed: Values; var fail = true
        val f = fixture(ValueExecutor {
            borrowed = it.reads.require(key)
            if (fail) error("Fixture evaluation failure")
            EntryValue.StringValue(borrowed.read(it.playerId))
        }, object : Values { override fun read(player: UUID?) = "Recovered" })
        try {
            assertThrows(IllegalStateException::class.java) { read(f) }
            assertThrows(IllegalStateException::class.java) { borrowed.read(player) }
            fail = false; assertEquals(EntryValue.StringValue("Recovered"), read(f))
            assertEquals(1, f.diagnostics.count { it.code == "evaluation.failed" })
        } finally { f.host.close() }
    }
    @Test fun `undeclared reads and mismatched contract versions or JVM types fail closed`() {
        for (mode in listOf("undeclared", "version", "type", "write")) {
            val f = fixture(ValueExecutor {
                when (mode) {
                    "version" -> it.reads.require(ContractKey(key.id, "2.0.0", Values::class.java))
                    "type" -> it.reads.require(ContractKey(key.id, key.version, OtherValues::class.java))
                    "write" -> {
                        @Suppress("UNCHECKED_CAST")
                        val writable = ContractKey("theatron:flow", "1.0.0", com.apeyron.theatron.api.flow.FlowExtensionContract::class.java) as ContractKey<ReadOnlyModuleContract>
                        it.reads.require(writable)
                    }
                    else -> it.reads.require(key)
                }
                EntryValue.StringValue("Unreachable")
            }, object : Values { override fun read(player: UUID?): String = error("Must not reach the provider") }, mode != "undeclared")
            try { assertThrows(IllegalStateException::class.java) { read(f) }; assertTrue(f.messages.isEmpty()) }
            finally { f.host.close() }
        }
    }
    @Test fun `read handles enforce the server thread and provider revocation during evaluation`() {
        lateinit var f: LifecycleFixture
        f = fixture(ValueExecutor {
            val borrowed = it.reads.require(key)
            val failed = AtomicReference<Throwable>()
            val worker = Thread { try { borrowed.read(player) } catch (error: Throwable) { failed.set(error) } }
            worker.start(); worker.join(2000)
            assertFalse(worker.isAlive); assertInstanceOf(IllegalStateException::class.java, failed.get())
            f.bindings.revoke(key.id)
            assertThrows(IllegalStateException::class.java) { borrowed.read(player) }
            EntryValue.StringValue("Retired result must not escape")
        }, object : Values { override fun read(player: UUID?) = "Value" })
        try {
            assertThrows(IllegalStateException::class.java) { read(f) }
            assertFalse(f.host.active); assertEquals(0, f.scheduler.pending)
        } finally { f.host.close() }
    }
    @Test fun `read-only contract declarations refuse resource acquisition and asynchronous APIs`() {
        val bindings = ModuleBindings(TestScheduler())
        assertThrows(IllegalArgumentException::class.java) {
            bindings.provide(ContractKey("fixture:resources", "1.0.0", ResourceRead::class.java), object : ResourceRead {
                override fun read(): AutoCloseable = error("Must not call provider")
            })
        }
        assertThrows(IllegalArgumentException::class.java) {
            bindings.provide(ContractKey("fixture:async", "1.0.0", AsyncRead::class.java), object : AsyncRead {
                override fun read(): CompletionStage<String> = error("Must not call provider")
            })
        }
        assertTrue(bindings.available().isEmpty())
    }
    @Test fun `opaque resource results are refused and cleaned before escaping an evaluation`() {
        val opaqueKey = ContractKey("fixture:opaque", "1.0.0", OpaqueRead::class.java)
        var closes = 0
        val f = LifecycleFixture(
            overrideEntry = "example:welcome_text" to RegisteredEntry.Value("example:welcome_text", ValueExecutor {
                it.reads.require(opaqueKey).read(); EntryValue.StringValue("Unreachable")
            }),
            manifestPatch = { it.getAsJsonArray("modules").add(JsonParser.parseString("""{"id":"fixture:opaque","version":"1.0.0"}""")) },
            configureBindings = { it.provide(opaqueKey, object : OpaqueRead { override fun read(): Any = AutoCloseable { closes++ } }) },
        )
        try { assertThrows(IllegalStateException::class.java) { read(f) }; assertEquals(1, closes) }
        finally { f.host.close() }
        assertEquals(1, closes)
    }
    @Test fun `condition evaluation uses the same bounded read-only scope`() {
        lateinit var borrowed: Values
        val f = LifecycleFixture(
            overrideEntry = "example:named_player" to RegisteredEntry.Condition("example:named_player", ConditionExecutor {
                borrowed = it.reads.require(key); borrowed.read(it.playerId) == "Allowed"
            }),
            manifestPatch = { it.getAsJsonArray("modules").add(JsonParser.parseString("""{"id":"fixture:values","version":"1.0.0"}""")) },
            configureBindings = { it.provide(key, object : Values { override fun read(player: UUID?) = "Allowed" }) },
        )
        try {
            assertTrue(f.host.condition("example:named_player", player, JsonObject(), values))
            assertThrows(IllegalStateException::class.java) { borrowed.read(player) }
        } finally { f.host.close() }
    }
    @Test fun `region query interface is borrowed only for one evaluation with exact immutable arguments`() {
        val regionKey = ContractKey("theatron:region-queries", "1.0.0", com.apeyron.theatron.api.region.RegionReadContract::class.java)
        val reference = com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:region", "direct:placement/region:square")
        val position = com.apeyron.theatron.api.world.BlockPosition(UUID.randomUUID(), -3, 71, 4)
        lateinit var borrowed: com.apeyron.theatron.api.region.RegionReadContract
        var calls = 0
        val f = LifecycleFixture(
            overrideEntry = "example:welcome_text" to RegisteredEntry.Value("example:welcome_text") {
                borrowed = it.reads.require(regionKey)
                EntryValue.StringValue(if (borrowed.contains(reference, position)) "inside" else "outside")
            },
            manifestPatch = { it.getAsJsonArray("modules").add(JsonParser.parseString("""{"id":"theatron:region-queries","version":"1.0.0"}""")) },
            configureBindings = { it.provide(regionKey, com.apeyron.theatron.api.region.RegionReadContract { region, point ->
                assertEquals(reference, region); assertEquals(position, point); calls++; true
            }) },
        )
        try {
            assertEquals(EntryValue.StringValue("inside"), read(f))
            assertThrows(IllegalStateException::class.java) { borrowed.contains(reference, position) }
            assertEquals(1, calls)
            assertTrue(f.diagnostics.isEmpty())
        } finally { f.host.close() }
    }

}
