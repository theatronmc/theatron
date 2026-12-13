package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonObject

internal fun JsonElement.obj(): JsonObject = asJsonObject
internal fun JsonElement.text(key: String): String = obj()[key].asString
internal fun JsonElement.optionalText(key: String): String? = obj()[key]?.asString
internal fun JsonElement.items(key: String): List<JsonElement> = obj()[key]?.asJsonArray?.toList() ?: emptyList()
internal fun JsonElement.isStringValue() = isJsonPrimitive && asJsonPrimitive.isString
internal fun JsonElement.isBooleanValue() = isJsonPrimitive && asJsonPrimitive.isBoolean
internal fun JsonElement.isNumberValue() = isJsonPrimitive && asJsonPrimitive.isNumber
