package com.apeyron.theatron.extensions.player

import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*

internal fun DescriptorBuilder.gameplayEffects() {
    entry("theatron:player.formatted-actionbar", "action", "Show a formatted action bar", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); message("text", "MiniMessage"); execution("Show the formatted message")
    }
    entry("theatron:player.actionbar", "action", "Show an action bar", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); message("text", "Message"); execution("Show the message")
    }
    entry("theatron:player.title", "action", "Show a title", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); message("title", "Title"); message("subtitle", "Subtitle", ""); execution("Show the title")
    }
    for ((id, label) in listOf("damage" to "Damage the player", "heal" to "Heal the player"))
        entry("theatron:player.$id", "action", label, PlayerEffectsContract.CAPABILITY.id()) {
            effect("at-most-once"); number("amount", "Amount"); execution(label)
        }
    entry("theatron:player.heal-binary64", "action", "Heal the player with exact precision", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once")
        description("Uses a finite binary64 amount greater than zero and at most 100000, capped at current maximum health. Existing decimal heal is unchanged.")
        consumes("theatron:player.amount_binary64", "structured", Binary64Value.TYPE_ID, Binary64Value.schema())
        port("amount", "input", "value", "structured", context = "theatron:player.amount_binary64",
            target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Exact amount")
        execution("Heal the player")
    }
    entry("theatron:player.velocity", "action", "Set player velocity", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once")
        for (axis in listOf("x", "y", "z")) number(axis, axis.uppercase())
        execution("Move the player")
    }
    entry("theatron:player.projectile", "action", "Launch a projectile", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once")
        connectedText("projectile", "Projectile")
        description("Launches an arrow, egg, ender pearl or snowball. Keys may include the minecraft namespace.")
        execution("Launch the projectile")
    }
    entry("theatron:player.take-item", "action", "Take items from the player", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); connectedText("itemKey", "Item"); amount("amount", "Amount", 1, 64); execution("Remove the items")
        description("Removes the full amount, or leaves the inventory unchanged if there are not enough matching items.")
    }
    entry("theatron:player.checkpoint", "action", "Set a respawn checkpoint", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); reference("point", "Checkpoint", "theatron:world-point"); execution("Set the checkpoint")
    }
}
private fun EntryBuilder.message(key: String, label: String, default: String? = null) {
    text(key, label, 4096, default = default, required = false)
    consumes("theatron:player.$key", "string")
    port(key, "input", "value", "string", context = "theatron:player.$key", literalField = key, label = label)
}
private fun EntryBuilder.number(key: String, label: String) {
    decimal(key, label, required = false); consumes("theatron:player.$key", "decimal")
    port(key, "input", "value", "decimal", context = "theatron:player.$key", literalField = key, label = label)
}
internal fun EntryRegistrar.gameplayEffects() {
    for (id in listOf("actionbar", "formatted-actionbar", "title", "damage", "heal", "heal-binary64", "velocity", "projectile", "take-item", "checkpoint")) action("theatron:player.$id") { context ->
        fun text(key: String) = (context.values.getValue("theatron:player.$key") as EntryValue.StringValue).value
        fun number(key: String) = (context.values.getValue("theatron:player.$key") as EntryValue.DecimalValue).value.toDouble()
        val request = when (id) {
            "actionbar" -> PlayerEffectsContract.ActionBar(context.playerId, text("text"))
            "formatted-actionbar" -> PlayerEffectsContract.FormattedActionBar(context.playerId, text("text"))
            "title" -> PlayerEffectsContract.Title(context.playerId, text("title"), text("subtitle"))
            "damage", "heal" -> PlayerEffectsContract.Health(context.playerId,
                if (id == "damage") PlayerEffectsContract.HealthOperation.DAMAGE else PlayerEffectsContract.HealthOperation.HEAL, number("amount"))
            "heal-binary64" -> PlayerEffectsContract.Health(context.playerId, PlayerEffectsContract.HealthOperation.HEAL,
                Binary64Value.fromJson((context.values.getValue("theatron:player.amount_binary64") as EntryValue.StructuredValue).value.asJsonObject).value())
            "velocity" -> PlayerEffectsContract.Velocity(context.playerId, number("x"), number("y"), number("z"))
            "projectile" -> PlayerEffectsContract.Projectile(context.playerId,
                PlayerEffectsContract.ProjectileKind.valueOf(text("projectile").removePrefix("minecraft:").uppercase()))
            "take-item" -> PlayerEffectsContract.TakeItem(context.playerId, text("itemkey"), Math.toIntExact((context.values.getValue("theatron:player.amount") as EntryValue.IntegerValue).value))
            else -> context.configuration().getAsJsonObject("point").let {
                PlayerEffectsContract.Checkpoint(context.playerId, RuntimeResourceReference(it["kind"].asString, it["key"].asString))
            }
        }
        val operation = context.contracts.require(ContractKey(PlayerEffectsContract.CAPABILITY.id(), PlayerEffectsContract.VERSION, PlayerEffectsContract::class.java)).submit(request)
        if (context.awaitCompletion(operation.completion) == PlayerEffectsContract.Result.APPLIED) ExecutionOutcome.Completed("out")
        else ExecutionOutcome.Failed("player.effect-rejected", "The player action could not be applied")
    }
}
