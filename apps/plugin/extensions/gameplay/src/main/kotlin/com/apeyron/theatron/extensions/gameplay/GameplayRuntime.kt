package com.apeyron.theatron.extensions.gameplay

import com.apeyron.theatron.extensions.sdk.runtime.*

class GameplayRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        for (id in listOf("called", "npc-called", "global-called")) entries.event("theatron:gameplay.$id") { _, _ -> AutoCloseable {} }
        entries.globalValues()
        entries.eventForwarder()
        entries.behavior("theatron:gameplay.wait") { context ->
            var remaining = context.configuration()["seconds"].asLong * 20
            while (remaining > 0) { val ticks = minOf(1200L, remaining); context.pauseTicks(ticks); remaining -= ticks }
            ExecutionOutcome.Completed("out")
        }
    }
}
