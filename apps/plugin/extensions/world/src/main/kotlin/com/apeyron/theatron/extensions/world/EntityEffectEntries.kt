package com.apeyron.theatron.extensions.world

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.WorldEntityEffectsContract
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.util.UUID

private const val DAMAGE = "theatron:world.damage-entity"

internal fun DescriptorBuilder.entityEffects() {
    module(WorldEntityEffectsContract.CAPABILITY.id(), WorldEntityEffectsContract.VERSION)
    entityAction("damage", "Damage an entity",
        "Deal damage from the current player to an explicit living entity UUID. Continues only when Paper's damage event " +
            "removed health; cancelled, immune, zero-damage and missing targets stop the path.", "Applied") {
        binaryInput("amount", "Damage (0.01–2048)")
        produces("theatron:world.dealt", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
        port("dealt", "output", "value", "structured", context = "theatron:world.dealt", target = Binary64Value.TYPE_ID,
            schema = Binary64Value.schema(), label = "Health removed")
    }
    entityAction("potion", "Apply a potion to an entity",
        "Uses exact ticks and amplifier, with ambient, particles and icon enabled. Dispatched does not mean Paper accepted the potion.") {
        text("effect", "Potion effect key", 128, required = false)
        consumes("theatron:world.effect", "string")
        port("effect", "input", "value", "string", context = "theatron:world.effect", literalField = "effect", label = "Potion effect key")
        integerInput("durationTicks", "duration_ticks", "Duration in ticks", 1, 1_728_000)
        integerInput("amplifier", "amplifier", "Amplifier", 0, 255)
    }
    entityAction("knockback", "Knock back an entity",
        "Replaces velocity using current full XYZ target-minus-player direction. Coincident positions use current player facing; zero clears velocity.") {
        binaryInput("strength", "Strength (0–16)")
    }
}

private fun DescriptorBuilder.entityAction(id: String, label: String, help: String, outLabel: String = "Dispatched", fields: EntryBuilder.() -> Unit) {
    entry("theatron:world.$id-entity", "action", label, WorldEntityEffectsContract.CAPABILITY.id()) {
        effect("at-most-once")
        description(help)
        consumes("theatron:world.entity", "string")
        port("entity", "input", "value", "string", context = "theatron:world.entity", label = "Entity UUID")
        fields()
        port("in", "input", label = label); port("out", "output", label = outLabel)
    }
}

private fun EntryBuilder.binaryInput(key: String, label: String) {
    consumes("theatron:world.$key", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
    port(key, "input", "value", "structured", context = "theatron:world.$key", target = Binary64Value.TYPE_ID,
        schema = Binary64Value.schema(), label = label)
}

private fun EntryBuilder.integerInput(field: String, key: String, label: String, minimum: Long, maximum: Long) {
    boundedInteger(field, label, minimum, maximum, required = false)
    consumes("theatron:world.$key", "integer")
    port(field, "input", "value", "integer", context = "theatron:world.$key", literalField = field, label = label)
}

internal fun EntryRegistrar.entityEffects() {
    // The one damage path: World confirms the outcome from Paper's damage event and the health the target lost.
    action(DAMAGE) { context ->
        val operation = context.contracts.require(ENTITY_EFFECTS).damage(WorldEntityEffectsContract.Damage(
            requireNotNull(context.playerId), context.entityTarget(), context.binary64("amount"), DAMAGE))
        val damaged = context.awaitCompletion(operation.completion)
        if (damaged.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out", mapOf("theatron:world.dealt" to
            EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(damaged.dealt().asDouble).toJson())))
        else ExecutionOutcome.Failed("world.damage-entity-${damaged.outcome().code()}", damaged.detail())
    }
    entityAction("knockback") { WorldEntityEffectsContract.Knockback(requireNotNull(playerId), entityTarget(), binary64("strength")) }
    entityAction("potion") {
        WorldEntityEffectsContract.Potion(requireNotNull(playerId), entityTarget(),
            (values.getValue("theatron:world.effect") as EntryValue.StringValue).value,
            integer("duration_ticks"), integer("amplifier"))
    }
}

private val ENTITY_EFFECTS = ContractKey(WorldEntityEffectsContract.CAPABILITY.id(),
    WorldEntityEffectsContract.VERSION, WorldEntityEffectsContract::class.java)

private fun EntryRegistrar.entityAction(id: String, request: ExecutionContext.() -> WorldEntityEffectsContract.Request) {
    action("theatron:world.$id-entity") { context ->
        val effect = context.request()
        val operation = context.contracts.require(ENTITY_EFFECTS).submit(effect)
        when (context.awaitCompletion(operation.completion)) {
            WorldEntityEffectsContract.Result.DISPATCHED -> ExecutionOutcome.Completed("out")
            WorldEntityEffectsContract.Result.ACTOR_UNAVAILABLE -> ExecutionOutcome.Failed("world.actor-unavailable", "The attributed player is unavailable")
            WorldEntityEffectsContract.Result.TARGET_UNAVAILABLE -> ExecutionOutcome.Failed("world.target-unavailable", "The selected living entity is unavailable")
        }
    }
}

private fun ExecutionContext.entityTarget(): UUID {
    val raw = (values.getValue("theatron:world.entity") as EntryValue.StringValue).value
    val target = UUID.fromString(raw)
    require(target.toString() == raw) { "Canonical entity UUID required" }
    return target
}

private fun ExecutionContext.binary64(key: String): Double {
    val value = values.getValue("theatron:world.$key") as EntryValue.StructuredValue
    require(value.typeId == Binary64Value.TYPE_ID) { "Binary64 value required" }
    return Binary64Value.fromJson(value.value.asJsonObject).value()
}

private fun ExecutionContext.integer(key: String): Int =
    Math.toIntExact((values.getValue("theatron:world.$key") as EntryValue.IntegerValue).value)
