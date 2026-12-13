package com.apeyron.theatron.extensions.farming

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.api.world.WorldBlockOperationsContract
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Crop
import com.apeyron.theatron.extensions.sdk.runtime.ContractKey
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension
import java.util.Locale

class FarmingRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.action(AREA_MINING) { context ->
            val configuration = context.configuration()
            val radius = configuration["radius"].asInt
            val layers = configuration["depth"]?.asInt ?: 1
            val mineable = WorldBlockOperationsContract.Mineable.valueOf(
                (configuration["mineable"]?.asString ?: "any").uppercase(Locale.ROOT))
            val details = context.values.getValue("theatron:farming.details") as EntryValue.StructuredValue
            require(details.typeId == ItemObservation.TYPE_ID) { "Item observation details required" }
            // Only a block observation names an origin; nothing is claimed without one.
            val origin = details.value.asJsonObject["blockPosition"]
                ?: return@action refused(AREA_MINING, AbilityOutcome.NO_ELIGIBLE_TARGET, "The observation names no broken block")
            val operation = context.contracts.require(BLOCKS).breakArea(WorldBlockOperationsContract.AreaBreak(
                requireNotNull(context.playerId), BlockPosition.fromJson(origin.asJsonObject), radius, layers, mineable, AREA_MINING))
            // World reports the job only once it has visited every block, stopped or been cancelled.
            val outcome = context.awaitCompletion(operation.completion)
            val counts = mapOf("theatron:farming.changed" to EntryValue.IntegerValue(outcome.changed().toLong()),
                "theatron:farming.skipped" to EntryValue.IntegerValue(outcome.skipped().toLong()))
            when (outcome.outcome()) {
                AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                else -> refused(AREA_MINING, outcome.outcome(), outcome.detail())
            }
        }
        entries.action(HARVEST) { context ->
            val configuration = context.configuration()
            val crops = CROPS.filter { (key, _, _) -> configuration[key]?.asBoolean ?: true }.map { it.second }.toSet()
            if (crops.isEmpty()) return@action refused(HARVEST, AbilityOutcome.NO_ELIGIBLE_TARGET, "No crop kind is chosen")
            val details = context.values.getValue("theatron:farming.details") as EntryValue.StructuredValue
            require(details.typeId == ItemObservation.TYPE_ID) { "Item observation details required" }
            val origin = details.value.asJsonObject["blockPosition"]
                ?: return@action refused(HARVEST, AbilityOutcome.NO_ELIGIBLE_TARGET, "The observation names no clicked block")
            val operation = context.contracts.require(BLOCKS).harvest(WorldBlockOperationsContract.Harvest(requireNotNull(context.playerId),
                BlockPosition.fromJson(origin.asJsonObject), configuration["radius"].asInt, configuration["height"].asInt, crops,
                (configuration["replant"]?.asString ?: "inventory") == "inventory", HARVEST))
            val harvested = context.awaitCompletion(operation.completion)
            val counts = mapOf("theatron:farming.harvested" to EntryValue.IntegerValue(harvested.harvested().toLong()),
                "theatron:farming.replanted" to EntryValue.IntegerValue(harvested.replanted().toLong()),
                "theatron:farming.skipped" to EntryValue.IntegerValue(harvested.skipped().toLong()))
            when (harvested.outcome()) {
                AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                else -> refused(HARVEST, harvested.outcome(), harvested.detail())
            }
        }
        entries.action(WATER) { context ->
            val configuration = context.configuration()
            val details = context.values.getValue("theatron:farming.details") as EntryValue.StructuredValue
            require(details.typeId == ItemObservation.TYPE_ID) { "Item observation details required" }
            // Nothing to water continues through its own port, so a program can refund the charge it spent first.
            val origin = details.value.asJsonObject["blockPosition"] ?: return@action ExecutionOutcome.Completed("nothing",
                mapOf("theatron:farming.changed" to EntryValue.IntegerValue(0), "theatron:farming.skipped" to EntryValue.IntegerValue(0)))
            val operation = context.contracts.require(BLOCKS).water(WorldBlockOperationsContract.Water(requireNotNull(context.playerId),
                BlockPosition.fromJson(origin.asJsonObject), configuration["radius"].asInt, configuration["moisture"].asInt, WATER))
            val outcome = context.awaitCompletion(operation.completion)
            val counts = mapOf("theatron:farming.changed" to EntryValue.IntegerValue(outcome.changed().toLong()),
                "theatron:farming.skipped" to EntryValue.IntegerValue(outcome.skipped().toLong()))
            when (outcome.outcome()) {
                AbilityOutcome.APPLIED -> ExecutionOutcome.Completed("out", counts)
                AbilityOutcome.PARTIAL -> ExecutionOutcome.Completed("partial", counts)
                // World found no dry farmland and took no job: nothing changed.
                AbilityOutcome.NO_ELIGIBLE_TARGET -> ExecutionOutcome.Completed("nothing", counts)
                else -> refused(WATER, outcome.outcome(), outcome.detail())
            }
        }
        entries.action(REFILL) { context ->
            val operation = context.contracts.require(BLOCKS).refill(WorldBlockOperationsContract.Refill(requireNotNull(context.playerId), REFILL))
            val refilled = context.awaitCompletion(operation.completion)
            if (refilled.outcome() == AbilityOutcome.APPLIED) ExecutionOutcome.Completed("out",
                mapOf("theatron:farming.source" to EntryValue.StringValue(refilled.source().get().name.lowercase(Locale.ROOT))))
            else refused(REFILL, refilled.outcome(), refilled.detail())
        }
    }

    companion object {
        const val AREA_MINING = "theatron:farming.area-mining"
        const val HARVEST = "theatron:farming.harvest"
        const val WATER = "theatron:farming.water"
        const val REFILL = "theatron:farming.refill"
        /** Configuration key, crop and label of every crop a harvest may choose. */
        val CROPS = listOf(Triple("wheat", Crop.WHEAT, "Wheat"), Triple("carrots", Crop.CARROTS, "Carrots"),
            Triple("potatoes", Crop.POTATOES, "Potatoes"), Triple("beetroots", Crop.BEETROOTS, "Beetroots"),
            Triple("netherWart", Crop.NETHER_WART, "Nether wart"))
        private val BLOCKS = ContractKey(WorldBlockOperationsContract.CAPABILITY.id(), WorldBlockOperationsContract.VERSION,
            WorldBlockOperationsContract::class.java)
        private fun refused(entry: String, outcome: AbilityOutcome, detail: String) =
            ExecutionOutcome.Failed("${entry.removePrefix("theatron:")}-${outcome.code()}", detail)
    }
}
