package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import java.math.BigDecimal

internal object ConfigurationSchema {
    private val decimal = Regex("^-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,9})?$")
    private val reserved = setOf("constructor", "prototype", "__proto__")
    private fun children(node: JsonElement): List<String> = when (node.text("kind")) {
        "list" -> listOf(node.text("items"))
        "object" -> node.items("fields").map { it.text("schema") }
        "choice" -> node.items("variants").map { it.text("schema") }
        else -> emptyList()
    }

    fun definition(schema: JsonElement): List<String> {
        val errors = mutableListOf<String>()
        fun fail(message: String) { if (errors.size < 64) errors.add(message) }
        val nodes = schema.items("nodes").associateBy { it.text("id") }
        if (nodes.size != schema.items("nodes").size) fail("Duplicate schema ID")
        if (nodes[schema.text("root")]?.text("kind") != "object") fail("Root must be object")
        val complete = mutableMapOf<String, Int>(); val active = mutableSetOf<String>()
        fun walk(id: String): Int {
            complete[id]?.let { return it }
            if (!active.add(id)) { fail("Recursive schema"); return 17 }
            val node = nodes[id]
            if (node == null) { fail("Missing schema $id"); active.remove(id); return 1 }
            val depth = 1 + (children(node).maxOfOrNull { walk(it) } ?: 0)
            active.remove(id); complete[id] = depth
            if (depth > 16) fail("Schema depth exceeds 16")
            return depth
        }
        walk(schema.text("root"))
        for ((id, node) in nodes) {
            if (id !in complete) fail("Unreachable schema $id")
            if (id in reserved) fail("Reserved schema key")
            val keys = when (node.text("kind")) {
                "object" -> node.items("fields").map { it.text("key") }
                "choice" -> node.items("variants").map { it.text("key") }
                else -> emptyList()
            }
            if (keys.distinct().size != keys.size || keys.any { it in reserved }) fail("Duplicate/reserved field")
            if (node.text("kind") in setOf("integer", "decimal") && node.obj().has("minimum") && node.obj().has("maximum")) {
                if (BigDecimal(node.obj()["minimum"].asString) > BigDecimal(node.obj()["maximum"].asString)) fail("Reversed numeric bounds")
            }
        }
        if (errors.isEmpty()) for ((id, node) in nodes) if (node.obj().has("default")) value(schema, node.obj()["default"], id).forEach(::fail)
        return errors.take(64)
    }

    fun value(schema: JsonElement, input: JsonElement, root: String = schema.text("root"), constraints: List<JsonElement> = emptyList()): List<String> {
        try { CanonicalJson.encode(input) } catch (e: Exception) { return listOf("JSON: ${e.message}") }
        val errors = mutableListOf<String>(); var visits = 0
        val nodes = schema.items("nodes").associateBy { it.text("id") }
        fun visit(id: String, data: JsonElement, path: String, depth: Int) {
            if (errors.size >= 64) return
            fun fail(message: String) { if (errors.size < 64) errors.add("$path: $message") }
            if (++visits > CanonicalJson.MAX_VALUES || depth > CanonicalJson.MAX_DEPTH) { fail("Evaluation limit"); return }
            val node = nodes[id] ?: run { fail("Unknown schema"); return }
            when (node.text("kind")) {
                "boolean" -> if (!data.isBooleanValue()) fail("Expected boolean")
                "integer" -> {
                    if (!data.isNumberValue()) { fail("Expected integer"); return }
                    val n = try { data.asBigDecimal.toBigIntegerExact() } catch (_: ArithmeticException) { fail("Expected integer"); return }
                    if (node.obj()["minimum"]?.asBigInteger?.let { n < it } == true || node.obj()["maximum"]?.asBigInteger?.let { n > it } == true) fail("Integer bounds")
                }
                "decimal" -> {
                    if (!data.isStringValue() || !decimal.matches(data.asString)) { fail("Expected decimal string"); return }
                    val n = BigDecimal(data.asString)
                    if (node.optionalText("minimum")?.let { n < BigDecimal(it) } == true || node.optionalText("maximum")?.let { n > BigDecimal(it) } == true) fail("Decimal bounds")
                }
                "string" -> if (!data.isStringValue() || data.asString.codePointCount(0, data.asString.length) > node.obj()["maxLength"].asInt) fail("String length/type")
                "enum" -> if (!data.isStringValue() || data !in node.items("values")) fail("Unknown enum")
                "reference" -> {
                    if (!data.isJsonObject || data.obj().keySet() != setOf("kind", "key") || data.obj()["kind"]?.isStringValue() != true || data.obj()["key"]?.isStringValue() != true || data.text("kind") != node.text("target") || !Regex("^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,511}$").matches(data.text("key"))) fail("Invalid typed reference")
                }
                "list" -> {
                    if (!data.isJsonArray || data.asJsonArray.size() > node.obj()["maxItems"].asInt) { fail("Bounded list required"); return }
                    data.asJsonArray.forEachIndexed { i, item -> visit(node.text("items"), item, "$path[$i]", depth + 1) }
                }
                "object" -> {
                    if (!data.isJsonObject) { fail("Expected object"); return }
                    val fields = node.items("fields").associateBy { it.text("key") }
                    if (data.obj().keySet().any { it !in fields }) fail("Unknown field")
                    val startErrors = errors.size
                    for ((key, field) in fields) {
                        if (data.obj().has(key)) visit(field.text("schema"), data.obj()[key], "$path.$key", depth + 1)
                        else if (field.obj()["required"].asBoolean) fail("Missing field $key")
                    }
                    if (errors.size == startErrors) for (constraint in constraints.filter { it.text("schema") == id }) {
                        val left = data.obj()[constraint.text("left")]; val right = data.obj()[constraint.text("right")]
                        val kind = nodes[fields[constraint.text("left")]?.text("schema")]?.text("kind")
                        val valid = when {
                            constraint.text("operator") == "requires" -> left?.isBooleanValue() != true || !left.asBoolean || right != null
                            left == null || right == null -> true
                            constraint.text("operator") == "less-or-equal" -> BigDecimal(left.asString) <= BigDecimal(right.asString)
                            kind == "decimal" -> BigDecimal(left.asString).compareTo(BigDecimal(right.asString)) == 0
                            else -> left == right
                        }
                        if (!valid) fail(constraint.text("message"))
                    }
                }
                "choice" -> {
                    if (!data.isJsonObject || data.obj().keySet() != setOf("tag", "value") || data.obj()["tag"]?.isStringValue() != true) { fail("Expected tagged choice"); return }
                    val variant = node.items("variants").find { it.text("key") == data.text("tag") }
                    if (variant == null) fail("Unknown choice") else visit(variant.text("schema"), data.obj()["value"], "$path.value", depth + 1)
                }
            }
        }
        visit(root, input, "$", 0)
        return errors
    }
}
