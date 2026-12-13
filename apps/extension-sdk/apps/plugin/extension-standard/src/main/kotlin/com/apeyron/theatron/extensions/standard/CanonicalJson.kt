package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonParser
import java.math.BigInteger
import java.nio.charset.StandardCharsets.UTF_8
import java.security.MessageDigest
import java.util.Collections
import java.util.IdentityHashMap

/** Exact v1 bytes shared with the TypeScript golden fixtures, not Gson's display encoding. */
object CanonicalJson {
    const val MAX_BYTES = 1_048_576
    const val MAX_DEPTH = 32
    const val MAX_VALUES = 50_000
    private val safeInteger = BigInteger("9007199254740991")

    @JvmStatic fun encode(input: JsonElement): String {
        val active = Collections.newSetFromMap(IdentityHashMap<JsonElement, Boolean>())
        var count = 0
        var bytes = 0
        fun charge(text: String): String {
            require(text.length <= MAX_BYTES) { "JSON byte limit" }
            bytes += text.toByteArray(UTF_8).size
            require(bytes <= MAX_BYTES) { "JSON byte limit" }
            return text
        }
        fun string(value: String): String {
            require(value.length <= MAX_BYTES) { "JSON byte limit" }
            val escaped = buildString {
                append('"')
                var i = 0
                while (i < value.length) {
                    val c = value[i++]
                    when {
                        c.isHighSurrogate() -> {
                            require(i < value.length && value[i].isLowSurrogate()) { "Unpaired surrogate" }
                            append(c); append(value[i++])
                        }
                        c.isLowSurrogate() -> error("Unpaired surrogate")
                        c == '"' -> append("\\\"")
                        c == '\\' -> append("\\\\")
                        c == '\b' -> append("\\b")
                        c == '\u000c' -> append("\\f")
                        c == '\n' -> append("\\n")
                        c == '\r' -> append("\\r")
                        c == '\t' -> append("\\t")
                        c.code < 32 -> append("\\u" + c.code.toString(16).padStart(4, '0'))
                        else -> append(c)
                    }
                }
                append('"')
            }
            return charge(escaped)
        }
        fun visit(value: JsonElement, depth: Int): String {
            require(++count <= MAX_VALUES && depth <= MAX_DEPTH) { "JSON structural limit" }
            if (value.isJsonNull) return charge("null")
            if (value.isJsonPrimitive) {
                val primitive = value.asJsonPrimitive
                if (primitive.isString) return string(primitive.asString)
                if (primitive.isBoolean) return charge(primitive.asBoolean.toString())
                val integer = primitive.asBigDecimal.toBigIntegerExact()
                require(integer.abs() <= safeInteger) { "Expected safe integer" }
                return charge(integer.toString())
            }
            require(active.add(value)) { "JSON cycle" }
            val result = if (value.isJsonArray) {
                require(value.asJsonArray.size() <= MAX_VALUES) { "JSON structural limit" }
                charge(",".repeat((value.asJsonArray.size() - 1).coerceAtLeast(0)))
                charge("[") + value.asJsonArray.joinToString(",") { visit(it, depth + 1) } + charge("]")
            } else {
                val keys = value.asJsonObject.keySet().sorted()
                charge(",".repeat((keys.size - 1).coerceAtLeast(0)))
                charge("{") + keys.joinToString(",") { string(it) + charge(":") + visit(value.asJsonObject[it], depth + 1) } + charge("}")
            }
            active.remove(value)
            return result
        }
        return visit(input, 0)
    }

    @JvmStatic fun digest(value: JsonElement): String = MessageDigest.getInstance("SHA-256")
        .digest(encode(value).toByteArray(UTF_8)).joinToString("") { "%02x".format(it) }

    @JvmStatic fun parseCanonical(text: String): JsonElement {
        require(text.length <= MAX_BYTES && text.toByteArray(UTF_8).size <= MAX_BYTES) { "JSON byte limit" }
        // Reject excessively deep text before allocating a parsed tree.
        var depth = 0; var quoted = false; var escaped = false
        for (c in text) {
            if (quoted) {
                if (escaped) escaped = false else if (c == '\\') escaped = true else if (c == '"') quoted = false
            } else when (c) {
                '"' -> quoted = true
                '[', '{' -> { depth++; require(depth <= MAX_DEPTH + 1) { "JSON structural limit" } }
                ']', '}' -> depth--
            }
        }
        val value = JsonParser.parseString(text)
        require(encode(value) == text) { "Artifact JSON is not canonical v1" }
        return value
    }
}
