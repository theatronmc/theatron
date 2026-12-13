package com.apeyron.theatron.extensions.item

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.content.ItemInteractionContract
import com.apeyron.theatron.api.content.ItemInteractionFilter
import com.apeyron.theatron.api.content.ItemCooldownContract
import com.apeyron.theatron.api.content.ItemCooldownKey
import com.apeyron.theatron.api.content.ItemChargeContract
import com.apeyron.theatron.api.content.ItemExperienceContract
import com.apeyron.theatron.api.content.ItemProjectileContract
import com.apeyron.theatron.api.content.CustomBlockEventsContract
import com.apeyron.theatron.api.content.FurnitureEventsContract
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.EvaluationContext
import java.util.Locale
import java.util.UUID

class ItemRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.inventoryEntries()
        entries.action("theatron:item.launch-projectile") { context ->
            val item = context.configuration().getAsJsonObject("item").let {
                RuntimeResourceReference(it["kind"].asString, it["key"].asString)
            }
            val velocity = context.values.getValue("theatron:item.velocity") as EntryValue.StructuredValue
            require(velocity.typeId == Binary64Value.TYPE_ID) { "Binary64 velocity required" }
            val operation = context.contracts.require(PROJECTILES).launch(ItemProjectileContract.Request(
                requireNotNull(context.playerId), item,
                (context.values.getValue("theatron:item.projectile") as EntryValue.StringValue).value,
                Binary64Value.fromJson(velocity.value.asJsonObject).value()))
            val result = context.awaitCompletion(operation.completion)
            if (result == ItemProjectileContract.Result.DISPATCHED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("item.projectile-${result.name.lowercase(Locale.ROOT).replace('_', '-')}",
                "Item projectile was not dispatched")
        }
        entries.condition("theatron:item.cooldown-ready") { context ->
            context.reads.require(READS).cooldownReady(context.cooldownKey())
        }
        entries.action("theatron:item.set-cooldown") { context ->
            val ticks = (context.values.getValue("theatron:item.cooldown_ticks") as EntryValue.IntegerValue).value
            val operation = context.contracts.require(COOLDOWNS).setCooldown(
                ItemCooldownContract.Request(context.cooldownKey(), Math.toIntExact(ticks)))
            val result = context.awaitCompletion(operation.completion)
            if (result == ItemCooldownContract.Result.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("item.cooldown-${result.name.lowercase(Locale.ROOT).replace('_', '-')}",
                "Item cooldown was not applied")
        }
        for (restore in listOf(false, true)) {
            entries.action(if (restore) "theatron:item.restore-charges" else "theatron:item.spend-charges") { context ->
                val source = context.observedSource()
                    ?: return@action ExecutionOutcome.Failed("item.source-missing", "A current physical Item observation is required")
                val amount = Math.toIntExact((context.values.getValue("theatron:item.charge_amount") as EntryValue.IntegerValue).value)
                val item = context.configuration().getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
                val operation = context.contracts.require(CHARGES).mutate(ItemChargeContract.Request(requireNotNull(context.playerId),
                    item, source, if (restore) amount.toInt() else -amount.toInt()))
                val result = context.awaitCompletion(operation.completion)
                if (result == ItemChargeContract.Result.APPLIED) ExecutionOutcome.Completed("out")
                else ExecutionOutcome.Failed("item.charges-${result.name.lowercase(Locale.ROOT)}", "Item charges were not changed")
            }
        }
        entries.action("theatron:item.bottle-experience") { context ->
            val source = context.observedSource()
                ?: return@action ExecutionOutcome.Failed("item.source-missing", "A current physical Item observation is required")
            val config = context.configuration()
            val item = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val bottles = config["bottles"].asInt
            val operation = context.contracts.require(EXPERIENCE).bottle(ItemExperienceContract.Request(requireNotNull(context.playerId),
                item, source, bottles * config["pointsPerBottle"].asInt, bottles,
                config["durability"]?.takeUnless { it.isJsonNull }?.asInt ?: 0))
            val bottled = context.awaitCompletion(operation.completion)
            if (bottled.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("item.bottle-experience-${bottled.outcome().code()}", bottled.detail())
        }
        entries.behavior("theatron:item.use") { context ->
            val source = context.observedSource()
            if (source == null) return@behavior ExecutionOutcome.Failed("item.source-missing", "A current physical Item observation is required")
            val config = context.configuration()
            val item = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val operation = context.contracts.require(INTERACTIONS).submit(ItemInteractionContract.Request(context.playerId, item,
                config["bindingId"].asString, source))
            val result = context.awaitCompletion(operation.completion)
            if (result == ItemInteractionContract.Result.ADMITTED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("item.use-${result.name.lowercase(Locale.ROOT).replace('_', '-')}", "Item interaction was not admitted")
        }
        for (kind in ItemEventsContract.Kind.values()) {
            val id = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            entries.event("theatron:item.$id") { context, emit ->
                val reference = context.configuration().getAsJsonObject("item").let {
                    RuntimeResourceReference(it["kind"].asString, it["key"].asString)
                }
                val filter = ItemInteractionFilter.fromJson(if (kind == ItemEventsContract.Kind.INTERACT)
                    context.configuration() else com.google.gson.JsonObject())
                context.contracts.require(EVENTS).subscribe(kind, reference) { occurrence ->
                    if (filter.matches(occurrence)) emit(ItemObservation.event(occurrence))
                }
            }
        }
        entries.event("theatron:item.block-interact") { context, emit ->
            val config = context.configuration()
            val reference = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val binding = config["bindingId"].asString
            require(CustomBlockEventsContract.BINDING_ID.matcher(binding).matches()) { "A block interaction binding id is required" }
            context.contracts.require(BLOCK_EVENTS).subscribe(CustomBlockEventsContract.Kind.INTERACT, reference) { occurrence ->
                if (occurrence.block().item() == reference && occurrence.interaction().map { it.bindingId() == binding }.orElse(false)) {
                    emit(EventOccurrence(occurrence.playerId().orElseThrow(), "out", mapOf(
                        "theatron:item.block_position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.block().position().toJson()),
                        "theatron:item.item" to EntryValue.ReferenceValue(reference.kind(), reference.key()))))
                }
            }
        }
        entries.event("theatron:item.furniture-interact") { context, emit ->
            val config = context.configuration()
            val reference = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val sneaking = config["sneaking"]?.takeUnless { it.isJsonNull }?.asString ?: "any"
            require(sneaking in SNEAKING) { "A furniture interaction's sneaking filter is any, sneaking or standing" }
            context.contracts.require(FURNITURE_EVENTS).subscribe(FurnitureEventsContract.Kind.INTERACTED, reference) { occurrence ->
                val interaction = occurrence.interaction().orElse(null)
                if (interaction != null && occurrence.furniture().item() == reference
                    && (sneaking == "any" || interaction.sneaking() == (sneaking == "sneaking"))) {
                    emit(EventOccurrence(occurrence.playerId().orElseThrow(), "out", mapOf(
                        "theatron:item.block_position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.furniture().anchor().toJson()),
                        "theatron:item.furniture_instance" to EntryValue.StringValue(occurrence.furniture().instanceId().toString()),
                        "theatron:item.furniture_state" to EntryValue.StringValue(interaction.state().orElse("")),
                        "theatron:item.item" to EntryValue.ReferenceValue(reference.kind(), reference.key()))))
                }
            }
        }
        entries.event("theatron:item.furniture-state") { context, emit ->
            val config = context.configuration()
            val reference = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val into = config["into"]?.takeUnless { it.isJsonNull }?.asString
            require(into == null || FurnitureEventsContract.STATE_KEY.matcher(into).matches()) { "A furniture state filter is a state key" }
            context.contracts.require(FURNITURE_EVENTS).subscribe(FurnitureEventsContract.Kind.STATE_CHANGED, reference) { occurrence ->
                val change = occurrence.stateChange().orElse(null)
                if (change != null && occurrence.furniture().item() == reference && (into == null || change.to() == into)) {
                    emit(EventOccurrence(occurrence.playerId().orElseThrow(), "out", mapOf(
                        "theatron:item.block_position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.furniture().anchor().toJson()),
                        "theatron:item.furniture_instance" to EntryValue.StringValue(occurrence.furniture().instanceId().toString()),
                        "theatron:item.furniture_state" to EntryValue.StringValue(change.to()),
                        "theatron:item.item" to EntryValue.ReferenceValue(reference.kind(), reference.key()))))
                }
            }
        }
        entries.event("theatron:item.furniture-occupancy") { context, emit ->
            val config = context.configuration()
            val reference = config.getAsJsonObject("item").let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val spot = config["spot"]?.takeUnless { it.isJsonNull }?.asString
            require(spot == null || spot in SPOTS) { "A furniture occupancy's spot filter is seat or bed" }
            val moment = config["moment"]?.takeUnless { it.isJsonNull }?.asString
            require(moment == null || moment in MOMENTS) { "A furniture occupancy's moment filter is entered or left" }
            val kinds = OCCUPANCY.filter { (spot == null || it.value.first == spot) && (moment == null || it.value.second == moment) }.keys
            // One subscription per kind the filters keep, closed together as the root's one registration; none stays if one fails.
            val registrations = mutableListOf<AutoCloseable>()
            val closeAll = AutoCloseable { registrations.forEach { it.close() } }
            for (kind in kinds) try {
                registrations += context.contracts.require(FURNITURE_EVENTS).subscribe(kind, reference) { occurrence ->
                    val occupancy = occurrence.occupancy().orElse(null)
                    if (occupancy != null && occurrence.kind() == kind && occurrence.furniture().item() == reference) {
                        emit(EventOccurrence(occurrence.playerId().orElseThrow(), "out", mapOf(
                            "theatron:item.block_position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.furniture().anchor().toJson()),
                            "theatron:item.furniture_instance" to EntryValue.StringValue(occurrence.furniture().instanceId().toString()),
                            "theatron:item.furniture_spot" to EntryValue.StringValue(OCCUPANCY.getValue(kind).first),
                            "theatron:item.furniture_spot_index" to EntryValue.IntegerValue(occupancy.spot().toLong()),
                            "theatron:item.furniture_leave_reason" to EntryValue.StringValue(
                                occupancy.reason().map { it.name.lowercase(Locale.ROOT) }.orElse("")),
                            "theatron:item.item" to EntryValue.ReferenceValue(reference.kind(), reference.key()))))
                    }
                }
            } catch (failure: RuntimeException) {
                closeAll.close()
                throw failure
            }
            closeAll
        }
        entries.condition("theatron:item.is-held") { context ->
            val config = context.configuration()
            val reference = config.getAsJsonObject("item").let {
                RuntimeResourceReference(it["kind"].asString, it["key"].asString)
            }
            val hand = if (config["hand"].asString == "off") ItemReadContract.Hand.OFF else ItemReadContract.Hand.MAIN
            context.reads.require(READS).read(context.playerId, hand).map { it.item() == reference }.orElse(false)
        }
    }

    private companion object {
        val PROJECTILES = ContractKey(ItemProjectileContract.CAPABILITY.id(), ItemProjectileContract.VERSION, ItemProjectileContract::class.java)
        val COOLDOWNS = ContractKey(ItemCooldownContract.CAPABILITY.id(), ItemCooldownContract.VERSION, ItemCooldownContract::class.java)
        val CHARGES = ContractKey(ItemChargeContract.CAPABILITY.id(), ItemChargeContract.VERSION, ItemChargeContract::class.java)
        val EXPERIENCE = ContractKey(ItemExperienceContract.CAPABILITY.id(), ItemExperienceContract.VERSION, ItemExperienceContract::class.java)
        val INTERACTIONS = ContractKey(ItemInteractionContract.CAPABILITY.id(), ItemInteractionContract.VERSION, ItemInteractionContract::class.java)
        val EVENTS = ContractKey(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION, ItemEventsContract::class.java)
        val READS = ContractKey(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION, ItemReadContract::class.java)
        val BLOCK_EVENTS = ContractKey(CustomBlockEventsContract.CAPABILITY.id(), CustomBlockEventsContract.VERSION, CustomBlockEventsContract::class.java)
        val FURNITURE_EVENTS = ContractKey(FurnitureEventsContract.CAPABILITY.id(), FurnitureEventsContract.VERSION, FurnitureEventsContract::class.java)
        val SNEAKING = setOf("any", "sneaking", "standing")
        /** Each occupancy kind as the root's filters name it: its spot, then its moment. */
        val OCCUPANCY = mapOf(
            FurnitureEventsContract.Kind.SEATED to ("seat" to "entered"), FurnitureEventsContract.Kind.STOOD_UP to ("seat" to "left"),
            FurnitureEventsContract.Kind.BED_ENTERED to ("bed" to "entered"), FurnitureEventsContract.Kind.BED_LEFT to ("bed" to "left"))
        val SPOTS = OCCUPANCY.values.map { it.first }.toSet()
        val MOMENTS = OCCUPANCY.values.map { it.second }.toSet()
    }
}

/** The admitted physical source an owning Item event carried; absent or noncanonical means none. */
private fun EvaluationContext.observedSource(): UUID? {
    val details = (values.getValue("theatron:item.details") as EntryValue.StructuredValue).value.asJsonObject
    val raw = details.get("sourceId")?.asString
    return raw?.let { runCatching { UUID.fromString(it) }.getOrNull() }?.takeIf { it.toString() == raw }
}

private fun EvaluationContext.cooldownKey(): ItemCooldownKey {
    val item = configuration().getAsJsonObject("item").let {
        RuntimeResourceReference(it["kind"].asString, it["key"].asString)
    }
    return ItemCooldownKey(requireNotNull(playerId), item,
        (values.getValue("theatron:item.cooldown_name") as EntryValue.StringValue).value)
}
