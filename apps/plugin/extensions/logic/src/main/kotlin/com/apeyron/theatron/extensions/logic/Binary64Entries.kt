package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.EvaluationContext

/** Exact binary64 values use the existing named structured transport, not bounded decimal. */
internal fun DescriptorBuilder.binary64Entries() {
    entry("theatron:logic.binary64", "value", "Binary64 number", "theatron:flow") {
        scopes("player", "server")
        text("value", "Canonical finite number", maxLength = 32)
        port("result", "output", "value", "structured", target = Binary64Value.TYPE_ID,
            schema = Binary64Value.schema(), label = "Number")
    }
    entry("theatron:logic.compare_binary64", "condition", "Compare binary64 numbers", "theatron:flow") {
        scopes("player", "server")
        enumChoice("operator", "Comparison", linkedMapOf("eq" to "Equal to", "neq" to "Not equal to",
            "lt" to "Less than", "lte" to "At most", "gt" to "Greater than", "gte" to "At least"), default = "eq")
        for (key in listOf("left", "right")) {
            consumes("theatron:logic.compare_$key", "structured", target = Binary64Value.TYPE_ID, schema = Binary64Value.schema())
            port(key, "input", "value", "structured", context = "theatron:logic.compare_$key",
                target = Binary64Value.TYPE_ID, schema = Binary64Value.schema(), label = key)
        }
        port("result", "output", "condition", "boolean", label = "Comparison result")
    }
}

internal fun EntryRegistrar.binary64Entries() {
    value("theatron:logic.binary64") { context ->
        val value = Binary64Value.fromJson(context.configuration())
        EntryValue.StructuredValue(Binary64Value.TYPE_ID, value.toJson())
    }
    condition("theatron:logic.compare_binary64") { context ->
        val left = context.binary64("left")
        val right = context.binary64("right")
        // Primitive operators preserve legacy signed-zero equality (unlike Double.compare).
        when (context.configuration()["operator"].asString) {
            "eq" -> left == right
            "neq" -> left != right
            "lt" -> left < right
            "lte" -> left <= right
            "gt" -> left > right
            "gte" -> left >= right
            else -> error("Unsupported binary64 comparison")
        }
    }
}

private fun EvaluationContext.binary64(key: String): Double {
    val value = values.getValue("theatron:logic.compare_$key") as EntryValue.StructuredValue
    return value.binary64()
}

internal fun EntryValue.StructuredValue.binary64(): Double {
    require(typeId == Binary64Value.TYPE_ID) { "Binary64 value required" }
    return Binary64Value.fromJson(value.asJsonObject).value()
}
