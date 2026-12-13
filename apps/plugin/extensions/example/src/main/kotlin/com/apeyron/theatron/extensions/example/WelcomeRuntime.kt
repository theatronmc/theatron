package com.apeyron.theatron.extensions.example

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.audience.AudienceExtensionContract
import com.apeyron.theatron.extensions.sdk.runtime.*

/** Public module contracts own gameplay access; the extension owns its story meaning. */
class WelcomeRuntime : RuntimeExtension {
    private val flow = ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java)
    private val audience = ContractKey("theatron:audience", AudienceExtensionContract.VERSION, AudienceExtensionContract::class.java)
    // Lifecycle hooks run only at server start, server stop and an explicit extensions reload, never when a publication changes.
    override fun initialize(context: LifecycleContext) = context.logger.info("lifecycle: initialize")
    override fun shutdown(context: LifecycleContext) = context.logger.info("lifecycle: shutdown")

    override fun register(entries: EntryRegistrar) {
        entries.event("example:arrival") { context, emit ->
            context.contracts.require(flow).onJoin { player, name ->
                emit(EventOccurrence(player, "out", mapOf("example:player_name" to EntryValue.StringValue(name))))
            }
        }
        entries.condition("example:named_player") { context ->
            (context.values["example:player_name"] as EntryValue.StringValue).value.isNotBlank()
        }
        entries.action("example:branch") { context ->
            val allowed = (context.values["example:allowed"] as EntryValue.BooleanValue).value
            ExecutionOutcome.Completed(if (allowed) "yes" else "no")
        }
        entries.value("example:welcome_text") { context ->
            EntryValue.StringValue("Welcome, ${(context.values["example:player_name"] as EntryValue.StringValue).value}!")
        }
        entries.action("example:message") { context ->
            context.contracts.require(flow).message(context.playerId, (context.values["example:welcome_text"] as EntryValue.StringValue).value)
            ExecutionOutcome.Completed("out")
        }
        entries.behavior("example:display") { context ->
            context.own(context.contracts.require(audience).display(context.playerId, context.configuration()["message"].asString))
            context.pauseTicks(100)
            ExecutionOutcome.Completed("finished")
        }
    }
}
