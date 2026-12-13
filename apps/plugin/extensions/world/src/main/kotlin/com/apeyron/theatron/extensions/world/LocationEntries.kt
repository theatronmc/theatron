package com.apeyron.theatron.extensions.world

import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.api.world.WorldReadContract
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.math.BigDecimal
import java.math.RoundingMode

internal fun DescriptorBuilder.locations() {
    val capability = WorldReadContract.CAPABILITY.id()
    entry("theatron:world.player-location", "value", "Player location", capability) {
        description("Reads the player's position when this value is used. An unavailable player stops the path.")
        locationOutput()
    }
    entry("theatron:world.player-location-available", "condition", "Player location is available", capability) {
        description("Check this before reading a player who may have disconnected.")
        port("result", "output", "condition", "boolean", label = "Available")
    }
    entry("theatron:world.offset-location", "value", "Offset a location", capability) {
        scopes("player", "server")
        description("Move a copy of the location along the world axes. Each offset is limited to 1,024 blocks.")
        locationInput("location", "Location")
        for (axis in listOf("x", "y", "z")) {
            boundedDecimal(axis, "$axis offset in blocks", "-1024", "1024", required = false)
            consumes("theatron:world.$axis", "decimal")
            port(axis, "input", "value", "decimal", context = "theatron:world.$axis", literalField = axis, label = "$axis offset")
        }
        locationOutput()
    }
    entry("theatron:world.location-coordinate", "value", "Location coordinate", capability) {
        scopes("player", "server")
        description("Read a coordinate or viewing angle, rounded to at most nine decimal places.")
        locationInput("location", "Location")
        enumChoice("axis", "Coordinate", linkedMapOf("x" to "X", "y" to "Y", "z" to "Z", "yaw" to "Yaw", "pitch" to "Pitch"), "x")
        port("result", "output", "value", "decimal", label = "Coordinate")
    }
    entry("theatron:world.locations-near", "condition", "Locations are near", capability) {
        scopes("player", "server")
        description("True within the chosen distance, including its boundary. Locations in different worlds are never near.")
        locationInput("location", "First location"); locationInput("other", "Second location")
        boundedDecimal("radius", "Distance in blocks", "0", "1000000", required = false)
        consumes("theatron:world.radius", "decimal")
        port("radius", "input", "value", "decimal", context = "theatron:world.radius", literalField = "radius", label = "Distance in blocks")
        port("result", "output", "condition", "boolean", label = "Within distance")
    }
}

private fun EntryBuilder.locationInput(key: String, label: String) {
    consumes("theatron:world.$key", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
    port(key, "input", "value", "structured", context = "theatron:world.$key", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = label)
}
private fun EntryBuilder.locationOutput() = port("result", "output", "value", "structured", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Location")
private fun EvaluationContext.location(key: String = "location") = WorldLocation.fromJson(
    (values.getValue("theatron:world.$key") as EntryValue.StructuredValue).value.asJsonObject)
private fun EvaluationContext.number(key: String, minimum: Double, maximum: Double): Double {
    val value = (values.getValue("theatron:world.$key") as EntryValue.DecimalValue).value.toDouble()
    require(value in minimum..maximum) { "$key must be between $minimum and $maximum" }
    return value
}
private val reads = ContractKey(WorldReadContract.CAPABILITY.id(), WorldReadContract.VERSION, WorldReadContract::class.java)
private fun WorldLocation.entry() = EntryValue.StructuredValue(WorldLocation.TYPE_ID, toJson())

internal fun EntryRegistrar.locations() {
    value("theatron:world.player-location") { context ->
        context.reads.require(reads).playerLocation(context.playerId).orElseThrow { IllegalStateException("Player location is unavailable") }.entry()
    }
    condition("theatron:world.player-location-available") { it.reads.require(reads).playerLocation(it.playerId).isPresent }
    value("theatron:world.offset-location") { context ->
        val location = context.location()
        WorldLocation(location.worldId(), location.x() + context.number("x", -1024.0, 1024.0),
            location.y() + context.number("y", -1024.0, 1024.0), location.z() + context.number("z", -1024.0, 1024.0),
            location.yaw(), location.pitch()).entry()
    }
    value("theatron:world.location-coordinate") { context ->
        val location = context.location()
        val coordinate = when (context.configuration()["axis"].asString) {
            "x" -> location.x(); "y" -> location.y(); "z" -> location.z()
            "yaw" -> location.yaw().toDouble(); "pitch" -> location.pitch().toDouble()
            else -> error("Unknown coordinate")
        }
        EntryValue.DecimalValue(BigDecimal.valueOf(coordinate).setScale(9, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString())
    }
    condition("theatron:world.locations-near") { context ->
        val first = context.location(); val second = context.location("other")
        val radius = context.number("radius", 0.0, 1_000_000.0)
        first.worldId() == second.worldId() && Math.hypot(Math.hypot(first.x() - second.x(), first.y() - second.y()), first.z() - second.z()) <= radius
    }
}
