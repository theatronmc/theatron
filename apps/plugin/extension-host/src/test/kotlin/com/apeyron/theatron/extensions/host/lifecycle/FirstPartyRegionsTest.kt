package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.region.RegionReadContract
import com.apeyron.theatron.api.region.RegionEventsContract
import com.apeyron.theatron.api.Registration
import java.util.function.Consumer
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID

/** Executes the verified thin JAR through the real host and its borrowed read boundary. */
class FirstPartyRegionsTest {
    private class Fixture : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val world = UUID.randomUUID()
        val key = "direct:placement/region:square"
        val reads = mutableListOf<Pair<RuntimeResourceReference, BlockPosition>>()
        var activeKey = key
        var unavailable = false
        val artifact = ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.regionsJar")), JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.regionsRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val contract = ContractKey(RegionReadContract.CAPABILITY.id(), RegionReadContract.VERSION, RegionReadContract::class.java)
        val eventContract = ContractKey(RegionEventsContract.CAPABILITY.id(), RegionEventsContract.VERSION, RegionEventsContract::class.java)
        data class Subscription(val kind: RegionEventsContract.Kind, val reference: RuntimeResourceReference, val callback: Consumer<RegionEventsContract.Occurrence>)
        val subscriptions = mutableListOf<Subscription>()
        val host: GenerationHost
        init {
            bindings.provide(eventContract, RegionEventsContract { kind, reference, callback ->
                val subscription = Subscription(kind, reference, callback)
                subscriptions.add(subscription)
                Registration { subscriptions.remove(subscription) }
            })
            bindings.provide(contract, RegionReadContract { reference, position ->
                reads.add(reference to position)
                check(!unavailable && reference.key() == activeKey && position.worldId() == world) { "Region or world unavailable" }
                position.x() in 0..16 && position.z() in 0..16
            })
            host = GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, diagnostics::add)
        }
        fun configuration(key: String = activeKey) = JsonObject().apply {
            add("region", JsonObject().apply { addProperty("kind", RegionReadContract.REGION_KIND); addProperty("key", key) })
        }
        fun values(x: Int = 8, z: Int = 8, worldId: UUID = world) = mapOf("theatron:regions.position" to
            EntryValue.StructuredValue(BlockPosition.TYPE_ID, BlockPosition(worldId, x, 70, z).toJson()))
        fun evaluate(configuration: JsonObject = configuration(), values: Map<String, EntryValue> = values()) =
            host.condition("theatron:regions.contains", UUID.randomUUID(), configuration, values)
        override fun close() { host.close() }
    }

    @Test fun `verified package reads full references and returns only actual containment results`() {
        Fixture().use { f ->
            assertEquals(3, f.artifact.manifest().getAsJsonArray("entries").size())
            assertTrue(f.evaluate())
            assertTrue(f.evaluate(values = f.values(0, 16)))
            assertFalse(f.evaluate(values = f.values(17, 8)))
            assertEquals(f.key, f.reads.first().first.key())
            assertEquals(BlockPosition(f.world, 8, 70, 8), f.reads.first().second)
            assertEquals(3, f.reads.size)
            assertEquals(0, f.scheduler.pending)
            assertEquals(0, f.host.instanceCount)
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `unknown world retired reference and provider failure are errors not outside`() {
        Fixture().use { f ->
            assertThrows(IllegalStateException::class.java) { f.evaluate(values = f.values(worldId = UUID.randomUUID())) }
            assertThrows(IllegalStateException::class.java) { f.evaluate(f.configuration("region:square")) }
            f.unavailable = true
            assertThrows(IllegalStateException::class.java) { f.evaluate() }
            f.unavailable = false
            f.activeKey = "scenario:" + "a".repeat(64) + ":1.0.0/direct:placement/region:square"
            assertThrows(IllegalStateException::class.java) { f.evaluate(f.configuration(f.key)) }
            assertTrue(f.evaluate())
            f.activeKey = f.key
            assertTrue(f.evaluate())
            assertEquals(4, f.diagnostics.count { it.code == "evaluation.failed" })
        }
    }

    @Test fun `configuration and structured input validation refuse malformed values before module reads`() {
        Fixture().use { f ->
            val wrongKind = f.configuration().apply { getAsJsonObject("region").addProperty("kind", "theatron:variable.boolean") }
            for (configuration in listOf(JsonObject(), wrongKind)) {
                assertThrows(IllegalStateException::class.java) { f.evaluate(configuration) }
            }
            for (field in listOf("worldId", "x")) {
                val malformed = BlockPosition(f.world, 8, 70, 8).toJson().apply {
                    if (field == "worldId") addProperty(field, "1-1-1-1-1") else addProperty(field, 2147483648L)
                }
                assertThrows(IllegalStateException::class.java) {
                    f.evaluate(values = mapOf("theatron:regions.position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, malformed)))
                }
            }
            assertThrows(IllegalStateException::class.java) { f.evaluate(values = emptyMap()) }
            assertThrows(IllegalStateException::class.java) {
                f.evaluate(values = mapOf("theatron:regions.position" to EntryValue.StructuredValue("other:position", BlockPosition(f.world, 8, 70, 8).toJson())))
            }
            assertTrue(f.reads.isEmpty())
        }
    }

    @Test fun `package requires exact Region contracts and revocation fences subsequent evaluation`() {
        Fixture().use { f ->
            assertEquals(1, ExtensionLoader.load(listOf(f.artifact), setOf(ContractVersion(RegionReadContract.CAPABILITY.id(), RegionReadContract.VERSION), ContractVersion(RegionEventsContract.CAPABILITY.id(), RegionEventsContract.VERSION))).size)
            val reads = ContractVersion(RegionReadContract.CAPABILITY.id(), RegionReadContract.VERSION)
            val events = ContractVersion(RegionEventsContract.CAPABILITY.id(), RegionEventsContract.VERSION)
            for (available in listOf(emptySet(), setOf(reads), setOf(events),
                setOf(reads, ContractVersion(events.id, "2.0.0")),
                setOf(events, ContractVersion(reads.id, "2.0.0")))) {
                assertThrows(IllegalArgumentException::class.java) { ActivationPlan.resolve(listOf(f.artifact), available) }
            }
            assertTrue(f.evaluate())
            f.bindings.revoke(RegionReadContract.CAPABILITY.id())
            assertFalse(f.host.active)
            assertThrows(IllegalStateException::class.java) { f.evaluate() }
            assertEquals(1, f.reads.size)
            assertEquals(0, f.scheduler.pending)
        }
    }
    @Test fun packagedEventsForwardReferencesAndPositionsAndRevokeCapturedCallbacks() {
        Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            for ((id, kind) in listOf("enter" to RegionEventsContract.Kind.ENTER, "exit" to RegionEventsContract.Kind.EXIT)) {
                val handle = f.host.subscribe("theatron:regions.$id", "region-$id", f.configuration(), received::add)
                val subscription = f.subscriptions.single()
                assertEquals(kind, subscription.kind)
                assertEquals(RuntimeResourceReference(RegionReadContract.REGION_KIND, f.key), subscription.reference)
                val player = UUID.randomUUID()
                subscription.callback.accept(RegionEventsContract.Occurrence(kind, player, subscription.reference,
                    BlockPosition(f.world, -16, 70, 0)))
                f.scheduler.advance()
                assertEquals(player, received.last().playerId)
                assertEquals("out", received.last().output)
                val position = received.last().values.getValue("theatron:regions.position") as EntryValue.StructuredValue
                assertEquals(BlockPosition(f.world, -16, 70, 0), BlockPosition.fromJson(position.value.asJsonObject))
                handle.close()
                val count = received.size
                subscription.callback.accept(RegionEventsContract.Occurrence(kind, player, subscription.reference,
                    BlockPosition(f.world, 1, 70, 0)))
                f.scheduler.advance()
                assertEquals(count, received.size)
                assertTrue(f.subscriptions.isEmpty())
            }
            f.host.subscribe("theatron:regions.enter", "region-revoke", f.configuration(), received::add)
            val captured = f.subscriptions.single()
            f.bindings.revoke(RegionEventsContract.CAPABILITY.id())
            captured.callback.accept(RegionEventsContract.Occurrence(captured.kind, UUID.randomUUID(), captured.reference,
                BlockPosition(f.world, 1, 70, 0)))
            f.scheduler.advance()
            assertEquals(2, received.size)
            assertFalse(f.host.active)
            assertTrue(f.subscriptions.isEmpty())
            assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun malformedEventConfigurationCannotAcquireASource() {
        Fixture().use { f ->
            for (configuration in listOf(JsonObject(), f.configuration().apply {
                getAsJsonObject("region").addProperty("kind", "theatron:item")
            })) {
                assertThrows(IllegalArgumentException::class.java) {
                    f.host.subscribe("theatron:regions.enter", "invalid", configuration) { }
                }
            }
            assertTrue(f.subscriptions.isEmpty())
        }
    }

}
