package com.apeyron.theatron.extensions.player

import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*

internal fun DescriptorBuilder.playerEffects() {
    entry("theatron:player.formatted-message", "action", "Send a formatted message", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); text("message", "MiniMessage", 4096, required = false)
        consumes("theatron:player.message_text", "string")
        port("text", "input", "value", "string", context = "theatron:player.message_text", literalField = "message", label = "MiniMessage")
        execution("Send the formatted message")
    }
    entry("theatron:player.teleport-location", "action", "Teleport to a location", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once")
        consumes("theatron:player.location", "structured", com.apeyron.theatron.api.world.WorldLocation.TYPE_ID, com.apeyron.theatron.api.world.WorldLocation.schema())
        port("location", "input", "value", "structured", context = "theatron:player.location", target = com.apeyron.theatron.api.world.WorldLocation.TYPE_ID,
            schema = com.apeyron.theatron.api.world.WorldLocation.schema(), label = "Destination")
        execution("Teleport the player")
    }
    entry("theatron:player.give-item", "action", "Give an item", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); text("itemKey", "Item", 256, required = false)
        consumes("theatron:player.item_key", "string")
        port("itemKey", "input", "value", "string", context = "theatron:player.item_key", literalField = "itemKey", label = "Item")
        amount("amount", "Amount", 1, 64); execution("Give the item")
    }
    entry("theatron:player.give-experience", "action", "Give experience", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); enumChoice("mode", "Experience", linkedMapOf("points" to "Points", "levels" to "Levels"), "points")
        amount("amount", "Amount", 1, 10_000); execution("Give experience")
    }
    entry("theatron:player.potion", "action", "Apply a potion effect", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); connectedText("effectKey", "Potion effect")
        amount("durationSeconds", "Duration in seconds", 1, 86_400); amount("amplifier", "Strength above level one", 0, 4)
        boolean("particles", "Show particles", true); execution("Apply the effect")
    }
    entry("theatron:player.sound", "action", "Play a sound", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); connectedText("soundKey", "Sound")
        enumChoice("category", "Sound category", linkedMapOf(
            "master" to "Master", "music" to "Music", "records" to "Records", "weather" to "Weather",
            "blocks" to "Blocks", "hostile" to "Hostile", "neutral" to "Neutral", "players" to "Players",
            "ambient" to "Ambient", "voice" to "Voice"), "master", required = false)
        for ((key, label) in listOf("volume" to "Volume", "pitch" to "Pitch")) {
            decimal(key, label, required = false); consumes("theatron:player.$key", "decimal")
            port(key, "input", "value", "decimal", context = "theatron:player.$key", literalField = key, label = label)
        }
        execution("Play the sound")
    }
    entry("theatron:player.teleport-point", "action", "Teleport to a map point", PlayerEffectsContract.CAPABILITY.id()) {
        effect("at-most-once"); reference("point", "Destination", "theatron:world-point"); execution("Teleport the player")
    }
    entry("theatron:player.command", "action", "Run a command", PlayerEffectsContract.CAPABILITY.id()) {
        scopes("player", "server")
        effect("at-most-once"); text("command", "Command", 4096, required = false)
        consumes("theatron:player.command_text", "string")
        port("text", "input", "value", "string", context = "theatron:player.command_text", literalField = "command", label = "Command")
        enumChoice("sender", "Run as", linkedMapOf("player" to "Player", "console" to "Server console"), "player")
        enumChoice("failure", "On failure", linkedMapOf("stop" to "Stop this path", "error" to "Follow the error path"), "stop", required = false)
        execution("Run the command"); port("error", "output", label = "Command failed")
    }
}
internal fun EntryBuilder.connectedText(key: String, label: String) {
    text(key, label, 256, required = false)
    consumes("theatron:player.${key.lowercase()}", "string")
    port(key, "input", "value", "string", context = "theatron:player.${key.lowercase()}", literalField = key, label = label)
}
internal fun EntryBuilder.amount(key: String, label: String, min: Long, max: Long) {
    boundedInteger(key, label, min, max, required = false)
    consumes("theatron:player.${key.lowercase()}", "integer")
    port(key, "input", "value", "integer", context = "theatron:player.${key.lowercase()}", literalField = key, label = label)
}
internal fun EntryBuilder.execution(label: String) { port("in", "input", label = label); port("out", "output", label = "Done") }

internal fun EntryRegistrar.playerEffects() {
    for (id in listOf("formatted-message", "give-item", "give-experience", "potion", "sound", "command", "teleport-point", "teleport-location")) action("theatron:player.$id") { context ->
        val config = context.configuration()
        fun number(key: String) = Math.toIntExact((context.values.getValue("theatron:player.${key.lowercase()}") as EntryValue.IntegerValue).value)
        val request = when (id) {
            "formatted-message" -> PlayerEffectsContract.FormattedMessage(context.playerId, (context.values.getValue("theatron:player.message_text") as EntryValue.StringValue).value)
            "give-item" -> PlayerEffectsContract.Item(context.playerId, (context.values.getValue("theatron:player.item_key") as EntryValue.StringValue).value, number("amount"))
            "give-experience" -> PlayerEffectsContract.Experience(context.playerId,
                if (config["mode"].asString == "levels") PlayerEffectsContract.ExperienceMode.LEVELS else PlayerEffectsContract.ExperienceMode.POINTS, number("amount"))
            "potion" -> PlayerEffectsContract.Potion(context.playerId, (context.values.getValue("theatron:player.effectkey") as EntryValue.StringValue).value, number("durationSeconds"), number("amplifier"), config["particles"].asBoolean)
            "sound" -> PlayerEffectsContract.Sound(context.playerId, (context.values.getValue("theatron:player.soundkey") as EntryValue.StringValue).value, (context.values.getValue("theatron:player.volume") as EntryValue.DecimalValue).value.toFloat(), (context.values.getValue("theatron:player.pitch") as EntryValue.DecimalValue).value.toFloat(),
                PlayerEffectsContract.SoundCategory.valueOf((config["category"]?.asString ?: "master").uppercase()))
            "teleport-point" -> config.getAsJsonObject("point").let { PlayerEffectsContract.TeleportPoint(context.playerId,
                com.apeyron.theatron.api.runtime.RuntimeResourceReference(it["kind"].asString, it["key"].asString)) }
            "teleport-location" -> PlayerEffectsContract.TeleportLocation(context.playerId,
                com.apeyron.theatron.api.world.WorldLocation.fromJson((context.values.getValue("theatron:player.location") as EntryValue.StructuredValue).value.asJsonObject))
            else -> PlayerEffectsContract.Command(context.playerId, (context.values.getValue("theatron:player.command_text") as EntryValue.StringValue).value, config["sender"].asString == "console")
        }
        val routeFailure = id == "command" && config["failure"]?.asString == "error"
        try {
            val operation = context.contracts.require(ContractKey(PlayerEffectsContract.CAPABILITY.id(), PlayerEffectsContract.VERSION, PlayerEffectsContract::class.java)).submit(request)
            if (context.awaitCompletion(operation.completion) == PlayerEffectsContract.Result.APPLIED) ExecutionOutcome.Completed("out")
            else if (routeFailure) ExecutionOutcome.Completed("error")
            else ExecutionOutcome.Failed("player.effect-rejected", "The player action could not be applied")
        } catch (cancelled: java.util.concurrent.CancellationException) { throw cancelled }
        catch (failure: Exception) {
            if (routeFailure) ExecutionOutcome.Completed("error") else throw failure
        }
    }
}
