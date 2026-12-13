package com.apeyron.theatron.extensions.gameplay

import com.apeyron.theatron.api.flow.GameplayEventData
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*

private const val EVENT = "theatron:gameplay.event"
internal fun DescriptorBuilder.globalEvents() {
    entry("theatron:gameplay.global-called", "event", "When a gameplay event occurs", "theatron:flow") {
        scopes("player", "server")
        produces(EVENT, "structured", GameplayEventData.TYPE_ID, GameplayEventData.schema())
        port("out", "output", label = "Run the workflow")
        port("event", "output", "value", "structured", context = EVENT, target = GameplayEventData.TYPE_ID, schema = GameplayEventData.schema(), label = "Captured event")
    }
    for (type in listOf("string", "integer", "decimal", "boolean", "text")) entry("theatron:gameplay.event-$type", if (type == "boolean") "condition" else "value", "Event $type", "theatron:flow") {
        scopes("player", "server"); eventInput(); text("key", "Event value", 128)
        port("result", "output", if (type == "boolean") "condition" else "value", if (type == "text") "string" else type, label = "Value at the event")
    }
    entry("theatron:gameplay.event-location", "value", "Event location", "theatron:flow") {
        scopes("player", "server"); eventInput()
        port("result", "output", "value", "structured", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Location at the event")
    }
}
internal fun EntryBuilder.eventInput() {
    consumes(EVENT, "structured", GameplayEventData.TYPE_ID, GameplayEventData.schema())
    port("event", "input", "value", "structured", context = EVENT, target = GameplayEventData.TYPE_ID, schema = GameplayEventData.schema(), label = "Captured event")
}
internal fun captured(context: EvaluationContext) = (context.values.getValue(EVENT) as EntryValue.StructuredValue).value.asJsonObject
internal fun EntryRegistrar.globalValues() {
    for (type in listOf("string", "integer", "decimal", "text")) value("theatron:gameplay.event-$type") { context ->
        val text = GameplayEventData.read(captured(context), context.configuration()["key"].asString, type)
        when (type) {
            "integer" -> EntryValue.IntegerValue(text.toLong())
            "decimal" -> EntryValue.DecimalValue(text)
            else -> EntryValue.StringValue(text)
        }
    }
    condition("theatron:gameplay.event-boolean") { context ->
        GameplayEventData.read(captured(context), context.configuration()["key"].asString, "boolean").toBooleanStrict()
    }
    value("theatron:gameplay.event-location") { context ->
        val location = captured(context)["location"] ?: error("Event has no captured location")
        EntryValue.StructuredValue(WorldLocation.TYPE_ID, WorldLocation.fromJson(location.asJsonObject).toJson())
    }
}
