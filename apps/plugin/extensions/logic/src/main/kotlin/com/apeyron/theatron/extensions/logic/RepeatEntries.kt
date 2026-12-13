package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.math.BigDecimal
import java.math.RoundingMode

internal fun DescriptorBuilder.repetitions() {
    entry("theatron:logic.repeat", "behavior", "Repeat actions", "theatron:flow") {
        scopes("player", "server"); effect("none")
        description("Start the connected actions a limited number of times. Repetitions may overlap. Player-scoped timers stop on player exit. All timers stop on publication replacement and do not resume after restart.")
        boundedInteger("count", "Number of repetitions", 1, 64, required = false)
        consumes("theatron:logic.count", "integer")
        port("count", "input", "value", "integer", context = "theatron:logic.count", literalField = "count", label = "Number of repetitions")
        boundedDecimal("intervalSeconds", "Seconds between repetitions", "0.05", "10", required = false)
        consumes("theatron:logic.interval", "decimal")
        port("interval", "input", "value", "decimal", context = "theatron:logic.interval", literalField = "intervalSeconds", label = "Seconds between repetitions")
        produces("theatron:logic.iteration", "integer")
        port("in", "input", label = "Start repeating")
        port("each", "output", label = "For each repetition")
        port("done", "output", label = "After the last repetition starts")
        port("iteration", "output", "value", "integer", context = "theatron:logic.iteration", label = "Repetition number")
    }
}

internal fun EntryRegistrar.repetitions() {
    behavior("theatron:logic.repeat") { context ->
        val count = (context.values.getValue("theatron:logic.count") as EntryValue.IntegerValue).value.toInt()
        val seconds = BigDecimal((context.values.getValue("theatron:logic.interval") as EntryValue.DecimalValue).value)
        // The host validates literal and connected inputs against the same bounded schema.
        val ticks = seconds.multiply(BigDecimal(20)).setScale(0, RoundingMode.CEILING).longValueExact()
        for (iteration in 1..count) {
            if (iteration > 1) context.pauseTicks(ticks)
            context.emit("each", mapOf("theatron:logic.iteration" to EntryValue.IntegerValue(iteration.toLong())))
        }
        ExecutionOutcome.Completed("done", mapOf("theatron:logic.iteration" to EntryValue.IntegerValue(count.toLong())))
    }
}
