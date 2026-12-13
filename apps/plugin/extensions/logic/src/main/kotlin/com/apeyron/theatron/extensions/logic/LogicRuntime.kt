package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.runtime.*
import java.util.function.DoubleSupplier
import java.util.function.LongBinaryOperator
import java.util.concurrent.ThreadLocalRandom

/** Explicit control flow and typed values; no implicit coercion or external gameplay effects. */
class LogicRuntime(
    private val random: DoubleSupplier = DoubleSupplier(Math::random),
    private val integerRandom: LongBinaryOperator = LongBinaryOperator { minimum, maximum ->
        ThreadLocalRandom.current().nextLong(minimum, maximum)
    },
) : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.repetitions()
        // This root is invoked explicitly by a published module action, never by a Paper listener.
        entries.event("theatron:logic.called") { _, _ -> AutoCloseable {} }
        entries.value("theatron:logic.integer-decimal") { EntryValue.DecimalValue((it.values["theatron:logic.integer"] as EntryValue.IntegerValue).value.toString()) }
        entries.comparisons()
        entries.binary64Entries()
        entries.chance(random)
        entries.integerSampling(integerRandom)
        entries.binary64Sampling(random)
        entries.condition("theatron:logic.boolean") { it.configuration()["value"].asBoolean }
        entries.condition("theatron:logic.not") { !it.boolean("value") }
        entries.condition("theatron:logic.all") { it.boolean("left") && it.boolean("right") }
        entries.condition("theatron:logic.any") { it.boolean("left") || it.boolean("right") }
        entries.action("theatron:logic.branch") {
            ExecutionOutcome.Completed(if (it.boolean("value")) "yes" else "no")
        }
    }
}

private fun EvaluationContext.boolean(key: String) = (values["theatron:logic.$key"] as EntryValue.BooleanValue).value
