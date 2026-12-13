package com.apeyron.theatron.extensions.gameplay

import com.apeyron.theatron.api.flow.GameplayEventData
import com.apeyron.theatron.api.flow.GameplayEventSink
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import java.math.BigDecimal
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

internal fun DescriptorBuilder.forwardedEvents() {
    entry("theatron:gameplay.forward-event", "action", "Forward a Flow Page event", GameplayEventSink.CAPABILITY.id()) {
        scopes("player", "server")
        text("page", "Page digest", 64)
        text("output", "Trigger output", 64)
        text("fields", "Forwarded event fields", 4096)
        port("in", "input", label = "Forward")
    }
    entry("theatron:gameplay.event-is-output", "condition", "Event ran through this output", "theatron:flow") {
        scopes("player", "server")
        eventInput()
        text("output", "Trigger output", 64)
        port("result", "output", "condition", "boolean", label = "Matching output")
    }
    entry("theatron:gameplay.event-boolean-value", "value", "Event boolean value", "theatron:flow") {
        scopes("player", "server")
        eventInput()
        text("key", "Event value", 128)
        port("result", "output", "value", "boolean", label = "Value at the event")
    }
}

internal fun EntryRegistrar.eventForwarder() {
    val boot = UUID.randomUUID().toString().replace("-", "").take(24)
    val sequence = AtomicLong()
    val sink = ContractKey(GameplayEventSink.CAPABILITY.id(), GameplayEventSink.VERSION, GameplayEventSink::class.java)
    action("theatron:gameplay.forward-event") { context ->
        val configuration = context.configuration()
        val page = configuration["page"].asString
        require(page.matches(Regex("[a-f0-9]{64}"))) { "Invalid Flow Page digest" }
        val fields = linkedMapOf<String, Any>(
            "pageDigest" to page,
            "extension.output" to configuration["output"].asString,
        )
        val names = configuration["fields"].asString.takeIf(String::isNotEmpty)?.split(',').orEmpty()
        require(names.size <= 30 && names.toSet().size == names.size) { "Invalid forwarded event fields" }
        for ((index, name) in names.withIndex()) {
            val value = when (val input = context.values[name]) {
                is EntryValue.BooleanValue -> input.value
                is EntryValue.IntegerValue -> input.value
                is EntryValue.DecimalValue -> BigDecimal(input.value)
                is EntryValue.StringValue -> input.value
                else -> error("Event did not supply the declared primitive $name")
            }
            fields["extension.$index"] = value
        }
        // The callable root uses a 16 KiB structured value. Reserve space for the metadata
        // added by Flow (player and location), and report an oversized occurrence at its source.
        val payload = fields.filterKeys { it != "pageDigest" } + ("metadataReserve" to "x".repeat(2048))
        try {
            EntryValue.StructuredValue(GameplayEventData.TYPE_ID, GameplayEventData.capture(payload, null))
        } catch (_: IllegalArgumentException) {
            return@action ExecutionOutcome.Failed("extension.event-value-budget", "Captured values exceed the Flow event byte budget")
        }
        val player = context.playerId
        val id = "extension-event:$page:$boot:${sequence.incrementAndGet()}:${player?.toString()?.replace("-", "") ?: "-"}"
        context.contracts.require(sink).emit(GameplayEventSink.Occurrence(id, GameplayEventSink.EXTENSION_EVENT, player, null, fields))
        ExecutionOutcome.Completed(null)
    }
    condition("theatron:gameplay.event-is-output") { context ->
        GameplayEventData.read(captured(context), "extension.output", "string") == context.configuration()["output"].asString
    }
    value("theatron:gameplay.event-boolean-value") { context ->
        EntryValue.BooleanValue(GameplayEventData.read(captured(context), context.configuration()["key"].asString, "boolean").toBooleanStrict())
    }
}
