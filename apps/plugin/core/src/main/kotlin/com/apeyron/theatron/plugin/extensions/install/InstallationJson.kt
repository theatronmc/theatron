package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.*
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.StringReader
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** Transport JSON need not be canonical, but duplicate fields and lossy decoding are forbidden. */
internal object InstallationJson {
    fun parse(bytes: ByteArray): JsonObject {
        require(bytes.size <= CanonicalJson.MAX_BYTES) { "JSON byte limit" }
        val text = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
        var count = 0
        JsonReader(StringReader(text)).use { reader ->
            reader.strictness = Strictness.STRICT
            fun read(depth: Int): JsonElement {
                require(depth <= CanonicalJson.MAX_DEPTH && ++count <= CanonicalJson.MAX_VALUES) { "JSON structural limit" }
                return when (reader.peek()) {
                    JsonToken.BEGIN_OBJECT -> JsonObject().apply {
                        reader.beginObject()
                        while (reader.hasNext()) {
                            val name = reader.nextName()
                            require(!has(name)) { "Duplicate JSON field" }
                            add(name, read(depth + 1))
                        }
                        reader.endObject()
                    }
                    JsonToken.BEGIN_ARRAY -> JsonArray().apply {
                        reader.beginArray()
                        while (reader.hasNext()) add(read(depth + 1))
                        reader.endArray()
                    }
                    JsonToken.STRING -> JsonPrimitive(reader.nextString())
                    JsonToken.NUMBER -> {
                        val raw = reader.nextString()
                        require(raw.length <= 64) { "JSON number limit" }
                        val number = raw.toBigDecimal()
                        require(number.signum() == 0 || (number.stripTrailingZeros().scale() <= 0
                            && number.precision().toLong() - number.scale() <= 16)) { "Expected bounded integer" }
                        JsonPrimitive(number)
                    }
                    JsonToken.BOOLEAN -> JsonPrimitive(reader.nextBoolean())
                    JsonToken.NULL -> { reader.nextNull(); JsonNull.INSTANCE }
                    else -> error("Unexpected JSON token")
                }
            }
            val value = read(0)
            require(reader.peek() == JsonToken.END_DOCUMENT && value.isJsonObject) { "Expected one JSON object" }
            CanonicalJson.encode(value) // Same integer, Unicode and aggregate limits as admitted artifacts.
            return value.asJsonObject
        }
    }
}

internal fun JsonObject.fields(vararg names: String) {
    require(keySet() == names.toSet()) { "Unexpected protocol fields" }
}
internal fun JsonObject.text(name: String): String {
    val value = get(name)
    require(value != null && value.isJsonPrimitive && value.asJsonPrimitive.isString) { "Expected string $name" }
    return value.asString
}
internal fun JsonObject.integer(name: String, min: Int = 1, max: Int = Int.MAX_VALUE): Int {
    val value = get(name)
    require(value != null && value.isJsonPrimitive && value.asJsonPrimitive.isNumber) { "Expected integer $name" }
    val number = value.asBigDecimal.intValueExact()
    require(number in min..max) { "Integer out of range" }
    return number
}
internal fun JsonObject.records(name: String): List<JsonObject> {
    val value = get(name)
    require(value != null && value.isJsonArray && value.asJsonArray.size() <= 128) { "Expected bounded array $name" }
    return value.asJsonArray.map { require(it.isJsonObject); it.asJsonObject }
}
