package com.apeyron.theatron.extensions.quest

import com.apeyron.theatron.api.quest.QuestEventsContract
import com.apeyron.theatron.api.quest.QuestReadContract
import com.apeyron.theatron.api.quest.QuestRewardContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

class QuestBlueprint : ExtensionBlueprint {
    override val runtimeClass = QuestRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:quest", "4.0.1", target) {
        module(com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY.id(), com.apeyron.theatron.api.quest.QuestMutationContract.VERSION)
        module(QuestReadContract.CAPABILITY.id(), QuestReadContract.VERSION)
        module(QuestEventsContract.CAPABILITY.id(), QuestEventsContract.VERSION)
        module(QuestRewardContract.CAPABILITY.id(), QuestRewardContract.VERSION)
        for (online in listOf(true, false)) entry(if (online) "theatron:quest.completion-called" else "theatron:quest.completion-server-called",
            "event", if (online) "Run a committed Quest completion" else "Run server-side Quest consequences", QuestEventsContract.CAPABILITY.id()) {
            port("out", "output", label = "Run the completion")
            val values = listOf("playerUuid" to "player_uuid", "questKey" to "key", "completion" to "completion") +
                if (online) listOf("playerName" to "player_name", "worldName" to "world_name", "x" to "x", "y" to "y", "z" to "z") else emptyList()
            for ((port, context) in values) {
                produces("theatron:quest.$context", "string")
                port(port, "output", "value", "string", context = "theatron:quest.$context", label = port)
            }
            if (online) {
                produces("theatron:quest.origin", "structured", com.apeyron.theatron.api.world.WorldLocation.TYPE_ID, com.apeyron.theatron.api.world.WorldLocation.schema())
                port("origin", "output", "value", "structured", context = "theatron:quest.origin", target = com.apeyron.theatron.api.world.WorldLocation.TYPE_ID,
                    schema = com.apeyron.theatron.api.world.WorldLocation.schema(), label = "Player location when completion starts")
            }
        }
        for ((id, label) in listOf("started" to "Quest started", "status-changed" to "Quest status changed",
            "objective-progressed" to "Quest objective progressed", "objective-completed" to "Quest objective completed",
            "completed" to "Quest completed")) {
            entry("theatron:quest.$id", "event", label, QuestEventsContract.CAPABILITY.id()) {
                reference("quest", "Quest", QuestReadContract.QUEST_KIND)
                port("out", "output", label = label)
                if (id.startsWith("objective-")) {
                    produces("theatron:quest.objective", "string")
                    produces("theatron:quest.progress", "integer")
                    port("objective", "output", "value", "string", context = "theatron:quest.objective", label = "Objective")
                    port("progress", "output", "value", "integer", context = "theatron:quest.progress", label = "Progress")
                }
                if (id == "completed") produces("theatron:quest.completion", "string")
            }
        }
        entry("theatron:quest.write", "action", "Apply a committed Quest change", com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY.id()) {
            effect("at-most-once")
            reference("quest", "Quest", QuestReadContract.QUEST_KIND)
            text("actionKey", "Committed action", 256)
            reference("variable", "Variable", "theatron:variable")
            reference("source", "Source variable", "theatron:variable", required = false)
            consumes("theatron:quest.completion", "string")
            port("in", "input", label = "Apply the change")
            port("out", "output", label = "Change saved")
        }
        entry("theatron:quest.reward", "action", "Grant a Quest reward", QuestRewardContract.CAPABILITY.id()) {
            effect("at-most-once")
            reference("quest", "Quest", QuestReadContract.QUEST_KIND)
            reference("reward", "Reward", QuestRewardContract.REWARD_KIND)
            consumes("theatron:quest.completion", "string")
            port("in", "input", label = "Grant the reward")
            port("out", "output", label = "Reward authorized")
        }
        for ((id, label) in listOf("is-active" to "Quest is active", "is-completed" to "Quest is completed")) {
            entry("theatron:quest.$id", "condition", label, QuestReadContract.CAPABILITY.id()) {
                reference("quest", "Quest", QuestReadContract.QUEST_KIND)
                port("result", "output", "condition", "boolean", label = label)
            }
        }
    }
}
