package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.DescriptorBuilder
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.runtime.*
import java.math.BigDecimal

/** Typed comparison is reusable graph logic, independent of where either value originated. */
internal fun DescriptorBuilder.comparisons() {
    for ((type, title) in listOf("integer" to "Compare integers", "decimal" to "Compare decimals", "string" to "Compare text")) {
        entry("theatron:logic.compare_$type", "condition", title, "theatron:flow") {
            scopes("player", "server")
            val operators = linkedMapOf("eq" to "Equal to", "neq" to "Not equal to")
            if (type != "string") operators.putAll(linkedMapOf(
                "gt" to "Greater than", "gte" to "At least", "lt" to "Less than", "lte" to "At most"))
            enumChoice("operator", "Comparison", operators, default = "eq")
            operand("left", "First value", type); operand("right", "Second value", type)
            port("result", "output", "condition", "boolean", label = "Comparison result")
        }
    }
}

private fun EntryBuilder.operand(key: String, label: String, type: String) {
    when (type) {
        "integer" -> integer(key, label, required = false)
        "decimal" -> decimal(key, label, required = false)
        "string" -> text(key, label, maxLength = 4096, required = false)
    }
    consumes("theatron:logic.compare_$key", type)
    port(key, "input", "value", type, context = "theatron:logic.compare_$key", label = label, literalField = key)
}

internal fun EntryRegistrar.comparisons() {
    condition("theatron:logic.compare_integer") { context ->
        context.compare((context.operand("left") as EntryValue.IntegerValue).value.compareTo(
            (context.operand("right") as EntryValue.IntegerValue).value))
    }
    condition("theatron:logic.compare_decimal") { context ->
        context.compare(BigDecimal((context.operand("left") as EntryValue.DecimalValue).value).compareTo(
            BigDecimal((context.operand("right") as EntryValue.DecimalValue).value)))
    }
    condition("theatron:logic.compare_string") { context ->
        val equal = (context.operand("left") as EntryValue.StringValue).value == (context.operand("right") as EntryValue.StringValue).value
        when (context.configuration()["operator"].asString) {
            "eq" -> equal
            "neq" -> !equal
            else -> error("Unsupported text comparison")
        }
    }
}

private fun EvaluationContext.operand(key: String) = values.getValue("theatron:logic.compare_$key")
private fun EvaluationContext.compare(order: Int) = when (configuration()["operator"].asString) {
    "eq" -> order == 0; "neq" -> order != 0; "gt" -> order > 0
    "gte" -> order >= 0; "lt" -> order < 0; "lte" -> order <= 0
    else -> error("Unsupported numeric comparison")
}
