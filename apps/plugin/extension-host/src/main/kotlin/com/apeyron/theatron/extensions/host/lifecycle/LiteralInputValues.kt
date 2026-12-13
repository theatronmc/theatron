package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive

/** Only admitted, schema-validated literals enter this conversion; no implicit scalar coercion. */
internal fun literalInputValue(value: JsonElement, type: JsonObject): EntryValue = when (type["kind"].asString) {
    "boolean" -> EntryValue.BooleanValue(value.asBoolean)
    "integer" -> EntryValue.IntegerValue(value.asLong)
    "decimal" -> EntryValue.DecimalValue(value.asString)
    "string" -> EntryValue.StringValue(value.asString)
    "reference" -> EntryValue.ReferenceValue(value.asJsonObject["kind"].asString, value.asJsonObject["key"].asString)
    else -> error("Unsupported literal input type")
}

internal fun EntryValue.toConfigurationJson(): JsonElement = when (this) {
    is EntryValue.StructuredValue -> value
    is EntryValue.BooleanValue -> JsonPrimitive(value)
    is EntryValue.IntegerValue -> JsonPrimitive(value)
    is EntryValue.DecimalValue -> JsonPrimitive(value)
    is EntryValue.StringValue -> JsonPrimitive(value)
    is EntryValue.ReferenceValue -> JsonObject().apply { addProperty("kind", kind); addProperty("key", key) }
}
