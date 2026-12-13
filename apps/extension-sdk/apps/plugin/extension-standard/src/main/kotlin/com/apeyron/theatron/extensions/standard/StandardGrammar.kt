package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonParser

/** Evaluates only our packaged meta-schema. Extension data never becomes executable rules. */
internal object StandardGrammar {
    private val definitions = JsonParser.parseReader(requireNotNull(javaClass.getResourceAsStream("/theatron-extension-standard-v1.schema.json"))
        .bufferedReader(Charsets.UTF_8)).obj().getAsJsonObject("\$defs")

    fun validate(value: JsonElement, root: String): List<String> {
        try { CanonicalJson.encode(value) } catch (error: Exception) { return listOf("JSON: ${error.message}") }
        val errors = mutableListOf<String>()
        fun visit(rule: JsonElement, input: JsonElement, path: String, out: MutableList<String>) {
            if (out.size >= 64) return
            fun fail(message: String) { if (out.size < 64) out.add("$path: $message") }
            val reference = rule.optionalText("\$ref")
            if (reference != null) { visit(definitions[reference.removePrefix("#/\$defs/")], input, path, out); return }
            if (rule.obj().has("anyOf")) {
                if (rule.items("anyOf").none { alternative -> val candidate = mutableListOf<String>(); visit(alternative, input, path, candidate); candidate.isEmpty() }) fail("Unsupported variant")
                return
            }
            if (rule.obj().has("const") && rule.obj()["const"] != input) fail("Wrong constant")
            if (rule.obj().has("enum") && input !in rule.items("enum")) fail("Unknown value")
            when (rule.optionalText("type")) {
                "string" -> {
                    if (!input.isStringValue()) { fail("Expected string"); return }
                    val length = input.asString.codePointCount(0, input.asString.length)
                    if (rule.obj()["minLength"]?.asInt?.let { length < it } == true || rule.obj()["maxLength"]?.asInt?.let { length > it } == true) fail("String length")
                    if (rule.optionalText("pattern")?.let { !Regex(it).containsMatchIn(input.asString) } == true) fail("String format")
                }
                "integer" -> {
                    if (!input.isNumberValue()) { fail("Expected integer"); return }
                    val n = try { input.asBigDecimal.toBigIntegerExact() } catch (_: ArithmeticException) { fail("Expected integer"); return }
                    if (rule.obj()["minimum"]?.asBigInteger?.let { n < it } == true || rule.obj()["maximum"]?.asBigInteger?.let { n > it } == true) fail("Integer bounds")
                }
                "boolean" -> if (!input.isBooleanValue()) fail("Expected boolean")
                "array" -> {
                    if (!input.isJsonArray) { fail("Expected array"); return }
                    val items = input.asJsonArray.toList()
                    if (rule.obj()["minItems"]?.asInt?.let { items.size < it } == true || rule.obj()["maxItems"]?.asInt?.let { items.size > it } == true) fail("Array bounds")
                    if (rule.obj()["uniqueItems"]?.asBoolean == true && items.map(CanonicalJson::encode).distinct().size != items.size) fail("Duplicate array values")
                    items.forEachIndexed { i, item -> visit(rule.obj()["items"], item, "$path[$i]", out) }
                }
                "object" -> {
                    if (!input.isJsonObject) { fail("Expected object"); return }
                    val properties = rule.obj().getAsJsonObject("properties")
                    for ((key, child) in input.obj().entrySet()) {
                        if (!properties.has(key)) fail("Unknown field $key") else visit(properties[key], child, "$path.$key", out)
                    }
                    for (key in rule.items("required")) if (!input.obj().has(key.asString)) fail("Missing field ${key.asString}")
                }
            }
        }
        visit(definitions[root], value, "$", errors)
        return errors
    }
}
