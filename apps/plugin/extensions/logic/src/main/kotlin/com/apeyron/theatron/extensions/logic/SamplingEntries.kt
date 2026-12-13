package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.EvaluationContext
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.api.value.Binary64Value
import java.util.function.DoubleSupplier
import java.util.function.LongBinaryOperator

internal fun DescriptorBuilder.integerSampling() {
    entry("theatron:logic.random-integer", "action", "Choose a random integer", "theatron:flow") {
        scopes("player", "server"); effect("none")
        description("Choose once when reached, including both bounds. Reuse the captured result downstream. Equal bounds return that value without sampling. Bounds use the shared safe-integer range.")
        for ((key, label) in listOf("minimum" to "Minimum", "maximum" to "Maximum")) {
            boundedInteger(key, label, -9_007_199_254_740_991L, 9_007_199_254_740_991L, required = false)
            consumes("theatron:logic.$key", "integer")
            port(key, "input", "value", "integer", context = "theatron:logic.$key", literalField = key, label = label)
        }
        produces("theatron:logic.sample", "integer")
        port("in", "input", label = "Choose once")
        port("out", "output", label = "After selection")
        port("result", "output", "value", "integer", context = "theatron:logic.sample", label = "Selected integer")
    }
}

internal fun EntryRegistrar.integerSampling(random: LongBinaryOperator) {
    action("theatron:logic.random-integer") { context ->
        val minimum = (context.values.getValue("theatron:logic.minimum") as EntryValue.IntegerValue).value
        val maximum = (context.values.getValue("theatron:logic.maximum") as EntryValue.IntegerValue).value
        require(minimum <= maximum) { "Minimum must not exceed maximum" }
        // IntegerValue bounds leave room for the exclusive upper endpoint without long overflow.
        val sample = if (minimum == maximum) minimum else random.applyAsLong(minimum, maximum + 1)
        require(sample in minimum..maximum) { "Random sample outside requested bounds" }
        ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample" to EntryValue.IntegerValue(sample)))
    }
}

internal fun DescriptorBuilder.binary64Sampling() {
    entry("theatron:logic.random-binary64", "action", "Choose a random binary64", "theatron:flow") {
        scopes("player", "server"); effect("none")
        description("Choose once when reached from the half-open interval [minimum, maximum). Bounds are finite binary64 values supplied by connected graph inputs.")
        for ((key, label) in listOf("minimum_binary64" to "Minimum", "maximum_binary64" to "Maximum")) {
            consumes("theatron:logic.$key", "structured", target = Binary64Value.TYPE_ID, schema = Binary64Value.schema())
            port(key, "input", "value", "structured", context = "theatron:logic.$key",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = label)
        }
        produces("theatron:logic.sample_binary64", "structured", target = Binary64Value.TYPE_ID, schema = Binary64Value.schema())
        port("in", "input", label = "Choose once")
        port("out", "output", label = "After selection")
        port("result", "output", "value", "structured", context = "theatron:logic.sample_binary64",
            target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Selected binary64")
    }
}

internal fun EntryRegistrar.binary64Sampling(random: DoubleSupplier) {
    action("theatron:logic.random-binary64") { context ->
        val minimum = context.binary64SamplingInput("minimum_binary64")
        val maximum = context.binary64SamplingInput("maximum_binary64")
        require(minimum <= maximum) { "Minimum must not exceed maximum" }
        val sample = if (minimum == maximum) minimum else {
            val draw = random.asDouble
            require(draw.isFinite() && draw >= 0.0 && draw < 1.0) { "Random draw must be in [0, 1)" }
            interpolate(minimum, maximum, draw)
        }
        val output = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(sample).toJson())
        ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to output))
    }
}

private fun EvaluationContext.binary64SamplingInput(key: String): Double {
    val value = values.getValue("theatron:logic.$key") as EntryValue.StructuredValue
    return value.binary64()
}

/** Convex interpolation avoids overflowing when finite bounds have opposite signs. */
private fun interpolate(minimum: Double, maximum: Double, draw: Double): Double {
    if (draw == 0.0) return minimum
    val candidate = Math.fma(minimum, 1.0 - draw, maximum * draw)
    require(candidate.isFinite()) { "Random sample is not finite" }
    if (candidate < minimum) return minimum
    if (candidate >= maximum) {
        val predecessor = Math.nextDown(maximum)
        return if (predecessor < minimum) minimum else predecessor
    }
    return candidate
}
