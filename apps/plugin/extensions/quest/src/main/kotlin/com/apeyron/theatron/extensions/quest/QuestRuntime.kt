package com.apeyron.theatron.extensions.quest

import com.apeyron.theatron.api.quest.QuestEventsContract
import com.apeyron.theatron.api.quest.QuestReadContract
import com.apeyron.theatron.api.quest.QuestRewardContract
import com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery
import com.apeyron.theatron.api.quest.QuestRuntime.Status
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.util.Locale

class QuestRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        for (id in listOf("completion-called", "completion-server-called")) entries.event("theatron:quest.$id") { _, _ -> AutoCloseable {} }
        for (kind in QuestEventsContract.Kind.values()) {
            entries.event("theatron:quest.${kind.name.lowercase(Locale.ROOT).replace('_', '-')}") { context, emit ->
                val ref = context.configuration().getAsJsonObject("quest")
                context.contracts.require(EVENTS).subscribe(kind, RuntimeResourceReference(ref["kind"].asString, ref["key"].asString)) { occurrence ->
                    val values = when (kind) {
                        QuestEventsContract.Kind.COMPLETED -> mapOf("theatron:quest.completion" to EntryValue.StringValue(occurrence.completionId()))
                        QuestEventsContract.Kind.OBJECTIVE_PROGRESSED, QuestEventsContract.Kind.OBJECTIVE_COMPLETED -> mapOf(
                            "theatron:quest.objective" to EntryValue.StringValue(occurrence.objectiveKey()),
                            "theatron:quest.progress" to EntryValue.IntegerValue(occurrence.progress()))
                        else -> emptyMap()
                    }
                    emit(EventOccurrence(occurrence.playerId(), "out", values))
                }
            }
        }
        entries.action("theatron:quest.write") { context ->
            val config = context.configuration()
            fun reference(key: String) = config.getAsJsonObject(key).let { RuntimeResourceReference(it["kind"].asString, it["key"].asString) }
            val contract = context.contracts.require(ContractKey(com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY.id(),
                com.apeyron.theatron.api.quest.QuestMutationContract.VERSION, com.apeyron.theatron.api.quest.QuestMutationContract::class.java))
            val operation = contract.submit(com.apeyron.theatron.api.quest.QuestMutationContract.Request(context.playerId, reference("quest"),
                (context.values.getValue("theatron:quest.completion") as EntryValue.StringValue).value, config["actionKey"].asString,
                reference("variable"), if (config.has("source")) reference("source") else null))
            if (context.awaitCompletion(operation.completion)) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("quest.write-rejected", "Quest could not apply the committed Story change")
        }
        entries.action("theatron:quest.reward") { context ->
            val config = context.configuration()
            val ref = config.getAsJsonObject("quest")
            val reward = config.getAsJsonObject("reward")
            val completion = (context.values.getValue("theatron:quest.completion") as EntryValue.StringValue).value
            val operation = context.contracts.require(REWARDS).submit(QuestRewardContract.Request(context.playerId,
                RuntimeResourceReference(ref["kind"].asString, ref["key"].asString), completion, RuntimeResourceReference(reward["kind"].asString, reward["key"].asString)))
            when (context.awaitCompletion(operation.completion)) {
                QuestCompletionRewardDelivery.DispatchResult.ACCEPTED, QuestCompletionRewardDelivery.DispatchResult.DUPLICATE -> ExecutionOutcome.Completed("out")
                else -> ExecutionOutcome.Failed("quest.reward-rejected", "Quest could not authorize the configured reward")
            }
        }
        for ((id, expected) in listOf("is-active" to Status.ACTIVE, "is-completed" to Status.COMPLETED)) {
            entries.condition("theatron:quest.$id") { context ->
                val ref = context.configuration().getAsJsonObject("quest")
                context.reads.require(READS).read(context.playerId,
                    RuntimeResourceReference(ref["kind"].asString, ref["key"].asString)).status() == expected
            }
        }
    }
    private companion object {
        val REWARDS = ContractKey(QuestRewardContract.CAPABILITY.id(), QuestRewardContract.VERSION, QuestRewardContract::class.java)
        val READS = ContractKey(QuestReadContract.CAPABILITY.id(), QuestReadContract.VERSION, QuestReadContract::class.java)
        val EVENTS = ContractKey(QuestEventsContract.CAPABILITY.id(), QuestEventsContract.VERSION, QuestEventsContract::class.java)
    }
}
