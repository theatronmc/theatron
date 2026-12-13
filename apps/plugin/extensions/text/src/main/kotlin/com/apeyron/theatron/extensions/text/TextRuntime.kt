package com.apeyron.theatron.extensions.text

import com.apeyron.theatron.extensions.sdk.runtime.*

/** Explicit scalar formatting and plain composition; no implicit coercion or truncation. */
class TextRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.value("theatron:text.boolean") { EntryValue.StringValue((it.values["theatron:text.scalar"] as EntryValue.BooleanValue).value.toString()) }
        entries.value("theatron:text.integer") { EntryValue.StringValue((it.values["theatron:text.scalar"] as EntryValue.IntegerValue).value.toString()) }
        entries.value("theatron:text.decimal") { EntryValue.StringValue((it.values["theatron:text.scalar"] as EntryValue.DecimalValue).value) }
        entries.value("theatron:text.parse-decimal") {
            val value = (it.values["theatron:text.number"] as EntryValue.StringValue).value
            require(value.matches(Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?"))) { "A plain decimal number is required" }
            EntryValue.DecimalValue(java.math.BigDecimal(value).stripTrailingZeros().toPlainString())
        }
        entries.value("theatron:text.literal") { EntryValue.StringValue(it.configuration()["text"].asString) }
        entries.value("theatron:text.combine") {
            val first = (it.values["theatron:text.first"] as EntryValue.StringValue).value
            val second = (it.values["theatron:text.second"] as EntryValue.StringValue).value
            require(first.length + second.length <= 4096) { "Combined text exceeds the 4096-character budget" }
            EntryValue.StringValue(first + second)
        }
    }
}
