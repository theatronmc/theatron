package com.apeyron.theatron.extensions.story

import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.story.StoryExtensionContract
import com.apeyron.theatron.api.story.StoryState
import com.apeyron.theatron.api.story.StoryWriteContract
import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.extensions.sdk.runtime.*

/** Every evaluation borrows a fresh read handle; no cached values, handles or writer access. */
class StoryRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.condition("theatron:story.external-boolean") { (external(it) as StoryValues.BooleanValue).value() }
        entries.value("theatron:story.external-integer") { EntryValue.IntegerValue((external(it) as StoryValues.IntegerValue).value()) }
        entries.value("theatron:story.external-decimal") { EntryValue.DecimalValue((external(it) as StoryValues.DecimalValue).value()) }
        entries.condition("theatron:story.boolean") { (read(it) as StoryValues.BooleanValue).value() }
        entries.value("theatron:story.integer") { EntryValue.IntegerValue((read(it) as StoryValues.IntegerValue).value()) }
        entries.value("theatron:story.decimal") { EntryValue.DecimalValue((read(it) as StoryValues.DecimalValue).value()) }
        entries.value("theatron:story.enum") { EntryValue.StringValue((read(it) as StoryValues.EnumValue).value()) }
        for ((name, operation) in listOf("boolean-set" to StoryState.MutationOperation.SET,
            "integer-set" to StoryState.MutationOperation.SET, "integer-add" to StoryState.MutationOperation.ADD,
            "decimal-set" to StoryState.MutationOperation.SET, "decimal-add" to StoryState.MutationOperation.ADD,
            "enum-set" to StoryState.MutationOperation.SET)) {
            entries.action("theatron:story.$name") { context ->
                val reference = context.configuration().getAsJsonObject("variable")
                val operand = when (name.substringBefore('-')) {
                    "boolean" -> StoryValues.BooleanValue((context.values["theatron:story.operand"] as EntryValue.BooleanValue).value)
                    "integer" -> StoryValues.IntegerValue((context.values["theatron:story.operand"] as EntryValue.IntegerValue).value)
                    "decimal" -> StoryValues.DecimalValue((context.values["theatron:story.operand"] as EntryValue.DecimalValue).value)
                    else -> StoryValues.EnumValue((context.values["theatron:story.operand"] as EntryValue.StringValue).value)
                }
                val operationResult = context.contracts.require(WRITES).submit(StoryWriteContract.Request(
                    context.playerId, RuntimeResourceReference(reference["kind"].asString, reference["key"].asString), operation, operand))
                context.awaitCompletion(operationResult.completion)
                ExecutionOutcome.Completed("out")
            }
        }
    }

    private fun read(context: EvaluationContext): StoryValues.Value {
        val reference = context.configuration().getAsJsonObject("variable")
        return context.reads.require(STORY).read(context.playerId,
            RuntimeResourceReference(reference["kind"].asString, reference["key"].asString)).value()
    }

    private fun external(context: EvaluationContext): StoryValues.Value {
        val reference = context.configuration().getAsJsonObject("binding")
        return context.reads.require(EXTERNAL).readExternal(context.playerId,
            RuntimeResourceReference(reference["kind"].asString, reference["key"].asString))
    }

    private companion object {
        val EXTERNAL = ContractKey(com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY.id(),
            com.apeyron.theatron.api.story.StoryExternalContract.VERSION, com.apeyron.theatron.api.story.StoryExternalContract::class.java)
        val WRITES = ContractKey(StoryWriteContract.CAPABILITY.id(), StoryWriteContract.VERSION, StoryWriteContract::class.java)
        val STORY = ContractKey(StoryExtensionContract.CAPABILITY.id(), StoryExtensionContract.VERSION, StoryExtensionContract::class.java)
    }
}
