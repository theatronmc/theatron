package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import java.util.function.DoubleSupplier

internal fun DescriptorBuilder.chance() {
    entry("theatron:logic.chance", "action", "Choose by chance", "theatron:flow") {
        scopes("player", "server")
        effect("none")
        description("Draw once when this action is reached. Probability must be between zero and one. Connect execution branches to short-circuit; this is not a reusable condition value.")
        consumes("theatron:logic.probability", "structured", target = Binary64Value.TYPE_ID, schema = Binary64Value.schema())
        port("probability", "input", "value", "structured", context = "theatron:logic.probability",
            target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = "Probability")
        port("in", "input", label = "Draw once")
        port("yes", "output", label = "Draw below probability")
        port("no", "output", label = "Draw at or above probability")
    }
}

internal fun EntryRegistrar.chance(random: DoubleSupplier) {
    action("theatron:logic.chance") { context ->
        val input = context.values.getValue("theatron:logic.probability") as EntryValue.StructuredValue
        require(input.typeId == Binary64Value.TYPE_ID) { "Binary64 probability required" }
        val probability = Binary64Value.fromJson(input.value.asJsonObject).value()
        require(probability in 0.0..1.0) { "Probability must be between zero and one" }
        val draw = random.asDouble
        require(draw.isFinite() && draw >= 0.0 && draw < 1.0) { "Random draw must be in [0, 1)" }
        ExecutionOutcome.Completed(if (draw < probability) "yes" else "no")
    }
}
