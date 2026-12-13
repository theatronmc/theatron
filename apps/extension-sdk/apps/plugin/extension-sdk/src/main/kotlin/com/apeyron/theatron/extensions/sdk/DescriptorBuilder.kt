package com.apeyron.theatron.extensions.sdk

import com.apeyron.theatron.extensions.standard.ExtensionStandard
import com.google.gson.JsonArray
import com.google.gson.JsonObject

private fun strings(vararg values: String) = JsonArray().apply { values.forEach(::add) }

/** Kotlin authoring convenience over the generated standard; no reflected config/UI model. */
fun extension(id: String, version: String, target: String, configure: DescriptorBuilder.() -> Unit): JsonObject =
    DescriptorBuilder(id, version, target).apply(configure).build()

class DescriptorBuilder internal constructor(id: String, version: String, target: String) {
    private val modules = JsonArray()
    private val dependencies = JsonArray()
    private val entries = JsonArray()
    private val manifest = JsonObject().apply {
        addProperty("protocol", 1); addProperty("id", id); addProperty("version", version)
        add("targets", strings(target)); add("modules", modules); add("dependencies", dependencies); add("entries", entries)
    }
    fun module(id: String, version: String) { modules.add(pin(id, version)) }
    fun dependency(id: String, version: String) { dependencies.add(pin(id, version)) }
    fun entry(id: String, family: String, label: String, contract: String, configure: EntryBuilder.() -> Unit = {}) {
        entries.add(EntryBuilder(id, family, label, contract).apply(configure).build())
    }
    /** Advanced descriptors still pass the same standard; never bypass validation. */
    fun entry(descriptor: JsonObject) { entries.add(descriptor.deepCopy()) }
    fun build(): JsonObject {
        val errors = ExtensionStandard.validateManifest(manifest)
        require(errors.isEmpty()) { errors.joinToString("\n") }
        return manifest.deepCopy()
    }
    private fun pin(id: String, version: String) = JsonObject().apply { addProperty("id", id); addProperty("version", version) }
}

class EntryBuilder internal constructor(id: String, family: String, label: String, contract: String) {
    private val fields = JsonArray()
    private val nodes = JsonArray().apply { add(JsonObject().apply { addProperty("id", "settings"); addProperty("kind", "object"); add("fields", fields) }) }
    private val ports = JsonArray()
    private val controls = JsonArray()
    private val data = JsonObject().apply {
        addProperty("id", id); addProperty("revision", 1); addProperty("family", family)
        add("scopes", strings("player")); add("ports", ports); add("consumes", JsonArray()); add("produces", JsonArray()); add("constraints", JsonArray())
        add("configuration", JsonObject().apply { addProperty("root", "settings"); add("nodes", nodes) })
        add("presentation", JsonObject().apply { addProperty("label", label); addProperty("description", ""); add("controls", controls) })
        add("lifecycle", JsonObject().apply {
            addProperty("mode", when (family) { "event" -> "occurrence"; "condition", "value" -> "evaluation"; "behavior" -> "managed"; else -> "action" })
            addProperty("thread", if (family in listOf("condition", "value")) "pure" else "server")
            addProperty("effect", if (family in listOf("action", "behavior")) "ephemeral" else "none")
            addProperty("contract", contract); addProperty("maxInstances", 64)
        })
    }
    fun scopes(vararg scopes: String) {
        require(scopes.isNotEmpty() && scopes.toSet().size == scopes.size)
        data.add("scopes", strings(*scopes))
    }

    fun effect(classification: String) { data.getAsJsonObject("lifecycle").addProperty("effect", classification) }

    /** Refuses, at activation, a configuration whose [left] field exceeds its [right] field. */
    fun atMost(left: String, right: String, message: String) {
        data.getAsJsonArray("constraints").add(JsonObject().apply {
            addProperty("schema", "settings"); addProperty("left", left); addProperty("operator", "less-or-equal")
            addProperty("right", right); addProperty("message", message)
        })
    }

    fun description(text: String) { data.getAsJsonObject("presentation").addProperty("description", text) }

    fun text(key: String, label: String, maxLength: Int = 160, default: String? = null, required: Boolean = true) {
        val schema = key + "Value"
        fields.add(JsonObject().apply { addProperty("key", key); addProperty("schema", schema); addProperty("required", required) })
        nodes.add(JsonObject().apply { addProperty("id", schema); addProperty("kind", "string"); addProperty("maxLength", maxLength); default?.let { addProperty("default", it) } })
        controls.add(JsonObject().apply { addProperty("schema", "settings"); addProperty("field", key); addProperty("label", label); addProperty("widget", "text") })
    }
    fun integer(key: String, label: String, required: Boolean = true) = number(key, label, "integer", required)
    fun boundedInteger(key: String, label: String, minimum: Long, maximum: Long, required: Boolean = true) {
        require(minimum <= maximum)
        integer(key, label, required)
        nodes.last().asJsonObject.apply { addProperty("minimum", minimum); addProperty("maximum", maximum) }
    }
    fun decimal(key: String, label: String, required: Boolean = true) = number(key, label, "decimal", required)
    fun boundedDecimal(key: String, label: String, minimum: String, maximum: String, required: Boolean = true) {
        require(java.math.BigDecimal(minimum) <= java.math.BigDecimal(maximum))
        decimal(key, label, required)
        nodes.last().asJsonObject.apply { addProperty("minimum", minimum); addProperty("maximum", maximum) }
    }
    private fun number(key: String, label: String, kind: String, required: Boolean) {
        val schema = key + "Value"
        fields.add(JsonObject().apply { addProperty("key", key); addProperty("schema", schema); addProperty("required", required) })
        nodes.add(JsonObject().apply { addProperty("id", schema); addProperty("kind", kind) })
        controls.add(JsonObject().apply { addProperty("schema", "settings"); addProperty("field", key); addProperty("label", label); addProperty("widget", "number") })
    }
    /** Presentation labels never replace stable enum values in saved configuration. */
    fun enumChoice(key: String, label: String, choices: Map<String, String>, default: String? = null, required: Boolean = true) {
        val schema = key + "Value"
        fields.add(JsonObject().apply { addProperty("key", key); addProperty("schema", schema); addProperty("required", required) })
        nodes.add(JsonObject().apply {
            addProperty("id", schema); addProperty("kind", "enum"); add("values", strings(*choices.keys.toTypedArray()))
            default?.let { addProperty("default", it) }
        })
        controls.add(JsonObject().apply { addProperty("schema", "settings"); addProperty("field", key); addProperty("label", label); addProperty("widget", "select") })
        choices.forEach { (value, title) -> presentationBinding("enumValues", JsonObject().apply {
            addProperty("schema", schema); addProperty("value", value); addProperty("label", title)
        }) }
    }
    fun reference(key: String, label: String, target: String, required: Boolean = true) {
        val schema = key + "Value"
        fields.add(JsonObject().apply { addProperty("key", key); addProperty("schema", schema); addProperty("required", required) })
        nodes.add(JsonObject().apply { addProperty("id", schema); addProperty("kind", "reference"); addProperty("target", target) })
        controls.add(JsonObject().apply { addProperty("schema", "settings"); addProperty("field", key); addProperty("label", label); addProperty("widget", "resource") })
    }
    fun boolean(key: String, label: String, default: Boolean? = null, required: Boolean = true) {
        val schema = key + "Value"
        fields.add(JsonObject().apply { addProperty("key", key); addProperty("schema", schema); addProperty("required", required) })
        nodes.add(JsonObject().apply { addProperty("id", schema); addProperty("kind", "boolean"); default?.let { addProperty("default", it) } })
        controls.add(JsonObject().apply { addProperty("schema", "settings"); addProperty("field", key); addProperty("label", label); addProperty("widget", "toggle") })
    }
    fun port(id: String, direction: String, channel: String = "execution", type: String? = null, context: String? = null, target: String? = null, label: String? = null, help: String? = null, literalField: String? = null, schema: JsonObject? = null) {
        require(label != null || help == null) { "Port help requires a presentation label" }
        require(target == null || type in setOf("reference", "structured")) { "Only reference and structured ports accept a target" }
        require((type == "structured") == (schema != null)) { "Structured ports require a schema" }
        ports.add(JsonObject().apply {
            addProperty("id", id); addProperty("direction", direction); addProperty("channel", channel)
            type?.let { add("type", JsonObject().apply { addProperty("kind", it); target?.let { addProperty("target", it) }; schema?.let { add("schema", it.deepCopy()) } }) }
            context?.let { addProperty("context", it) }
            literalField?.let { addProperty("literalField", it) }
        })
        label?.let { portLabel(id, it, help) }
    }
    /** Display metadata binds identities without changing executable port or tagged-choice storage. */
    private fun portLabel(port: String, label: String, help: String? = null) = presentationBinding("ports", JsonObject().apply {
        addProperty("port", port); addProperty("label", label); help?.let { addProperty("help", it) }
    })
    private fun presentationBinding(section: String, binding: JsonObject) {
        val presentation = data.getAsJsonObject("presentation")
        val bindings = presentation.getAsJsonArray(section) ?: JsonArray().also { presentation.add(section, it) }
        bindings.add(binding)
    }
    fun consumes(key: String, type: String, target: String? = null, schema: JsonObject? = null) = context("consumes", key, type, target, schema)
    fun produces(key: String, type: String, target: String? = null, schema: JsonObject? = null) = context("produces", key, type, target, schema)
    private fun context(section: String, key: String, type: String, target: String?, schema: JsonObject?) {
        data.getAsJsonArray(section).add(JsonObject().apply {
            addProperty("key", key)
            add("type", JsonObject().apply { addProperty("kind", type); target?.let { addProperty("target", it) }; schema?.let { add("schema", it.deepCopy()) } })
        })
    }
    internal fun build(): JsonObject = data.deepCopy()
}
