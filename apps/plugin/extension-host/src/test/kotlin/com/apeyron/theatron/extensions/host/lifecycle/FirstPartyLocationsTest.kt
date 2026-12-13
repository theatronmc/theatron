package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.Optional
import java.util.UUID

class FirstPartyLocationsTest {
    private class Fixture : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val player = UUID.randomUUID()
        var location: WorldLocation? = WorldLocation(UUID.randomUUID(), 1.25, 65.0, -2.5, 90f, -30f)
        var calls = 0
        val host: GenerationHost
        init {
            val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.worldJar")),
                JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.worldRelease")))).asJsonObject),
                HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
            bindings.worldReads { id -> calls++; Optional.ofNullable(if (id == player) location else null) }
            bindings.unusedEntityEffects()
            bindings.provide(ContractKey(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION, WorldEffectsContract::class.java),
                WorldEffectsContract { error("A location evaluator must never submit an effect") })
            host = GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {})
        }
        fun value(id: String, values: Map<String, EntryValue> = emptyMap(), config: JsonObject = JsonObject()) = host.value("theatron:world.$id", player, config, values)
        fun condition(id: String, values: Map<String, EntryValue> = emptyMap()) = host.condition("theatron:world.$id", player, JsonObject(), values)
        fun input(location: WorldLocation = this.location!!) = EntryValue.StructuredValue(WorldLocation.TYPE_ID, location.toJson())
        override fun close() { host.close() }
    }

    @Test fun `player reads are current and missing data never becomes a fake origin`() = Fixture().use { f ->
        assertTrue(f.condition("player-location-available"))
        val first = f.value("player-location") as EntryValue.StructuredValue
        f.location = WorldLocation(f.location!!.worldId(), 12.5, 80.0, 3.0, 0f, 0f)
        assertEquals(12.5, WorldLocation.fromJson((f.value("player-location") as EntryValue.StructuredValue).value.asJsonObject).x())
        assertEquals(1.25, WorldLocation.fromJson(first.value.asJsonObject).x())
        f.location = null
        assertFalse(f.condition("player-location-available"))
        assertThrows(IllegalStateException::class.java) { f.value("player-location") }
    }

    @Test fun `offsets preserve orientation and isolate sibling input snapshots`() = Fixture().use { f ->
        val original = f.input()
        val inputs = mapOf("theatron:world.location" to original, "theatron:world.x" to EntryValue.DecimalValue("3.5"),
            "theatron:world.y" to EntryValue.DecimalValue("-2"), "theatron:world.z" to EntryValue.DecimalValue("0"))
        val moved = f.value("offset-location", inputs) as EntryValue.StructuredValue
        val expected = WorldLocation(f.location!!.worldId(), 4.75, 63.0, -2.5, 90f, -30f)
        assertEquals(expected, WorldLocation.fromJson(moved.value.asJsonObject))
        moved.value.asJsonObject.addProperty("x", "999")
        assertEquals(expected, WorldLocation.fromJson(moved.value.asJsonObject))
        assertEquals(f.location, WorldLocation.fromJson(original.value.asJsonObject))
        assertEquals(0, f.calls)
        assertThrows(IllegalArgumentException::class.java) { f.value("offset-location", inputs + ("theatron:world.x" to EntryValue.DecimalValue("1024.01"))) }
    }

    @Test fun `coordinates and inclusive proximity compose without crossing worlds`() = Fixture().use { f ->
        val point = f.location!!
        val values = mapOf("theatron:world.location" to f.input())
        val coordinate = f.value("location-coordinate", values, JsonObject().apply { addProperty("axis", "x") }) as EntryValue.DecimalValue
        assertEquals("1.25", coordinate.value)
        val other = WorldLocation(point.worldId(), point.x() + 3, point.y() + 4, point.z(), 0f, 0f)
        val proximity = values + mapOf("theatron:world.other" to f.input(other), "theatron:world.radius" to EntryValue.DecimalValue("5"))
        assertTrue(f.condition("locations-near", proximity))
        assertFalse(f.condition("locations-near", proximity + ("theatron:world.radius" to EntryValue.DecimalValue("4.99"))))
        assertFalse(f.condition("locations-near", proximity + ("theatron:world.other" to f.input(WorldLocation(UUID.randomUUID(), point.x(), point.y(), point.z(), 0f, 0f)))))
        assertThrows(IllegalArgumentException::class.java) { f.condition("locations-near", proximity + ("theatron:world.radius" to EntryValue.DecimalValue("-1"))) }
    }
}
