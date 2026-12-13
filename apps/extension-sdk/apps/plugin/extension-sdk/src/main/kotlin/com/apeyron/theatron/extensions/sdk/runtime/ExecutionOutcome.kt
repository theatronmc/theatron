package com.apeyron.theatron.extensions.sdk.runtime

/** Graph routing is explicit. Runtime failures stop; domain branches may use any declared output. */
sealed interface ExecutionOutcome {
    class Completed(val output: String?, values: Map<String, EntryValue> = emptyMap()) : ExecutionOutcome {
        val values = snapshotEntryValues(values)
        init { require(output == null || output.matches(Regex("[a-z][a-zA-Z0-9_]{0,63}"))) }
        override fun equals(other: Any?) = other is Completed && output == other.output && values == other.values
        override fun hashCode() = 31 * (output?.hashCode() ?: 0) + values.hashCode()
        override fun toString() = "Completed(output=$output)"
    }
    data class Failed(val code: String, val message: String) : ExecutionOutcome {
        init { require(code.matches(Regex("[a-zA-Z0-9._-]{1,128}")) && message.length <= 2048) }
    }
}
