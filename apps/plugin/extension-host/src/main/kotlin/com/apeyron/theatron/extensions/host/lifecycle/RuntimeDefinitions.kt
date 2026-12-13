package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.LoadedExtension
import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.standard.ExtensionStandard
import com.google.gson.JsonElement
import com.google.gson.JsonObject

internal class RuntimeDefinition(val extension: LoadedExtension, val executor: RegisteredEntry, val descriptor: JsonObject) {
    val id = executor.id
    fun subject(player: java.util.UUID?) {
        require(player != null || descriptor.getAsJsonArray("scopes").any { it.asString == "server" }) { "Entry requires a player" }
    }
    val literalInputs = descriptor.getAsJsonArray("ports").map { it.asJsonObject }.filter { it.has("literalField") }
    val maxInstances = descriptor.getAsJsonObject("lifecycle")["maxInstances"].asInt
    fun configuration(value: JsonObject): JsonObject {
        val detached = value.deepCopy()
        val errors = ExtensionStandard.validateConfiguration(descriptor, detached)
        require(errors.isEmpty()) { "Invalid configuration for $id: ${errors.joinToString("; ")}" }
        return detached
    }
    fun context(values: Map<String, EntryValue>, direction: String = "consumes") {
        require(values.size <= 64) { "Context value budget exceeded" }
        val declared = descriptor.getAsJsonArray(direction)
        for (item in declared) {
            val key = item.asJsonObject["key"].asString
            require(matches(values[key], item.asJsonObject["type"])) { "Invalid or missing $key for $id" }
        }
        if (direction == "produces") require(values.keys == declared.map { it.asJsonObject["key"].asString }.toSet()) { "Undeclared produced context for $id" }
    }
    /** Low-level invocations carry resolved values; validate providers against literal field constraints too. */
    fun inputs(configuration: JsonObject, values: Map<String, EntryValue>) {
        context(values)
        if (literalInputs.isEmpty()) return
        val resolved = configuration.deepCopy()
        for (port in literalInputs) {
            val value = values.getValue(port["context"].asString)
            val json = value.toConfigurationJson()
            val field = port["literalField"].asString
            require(!configuration.has(field) || configuration[field] == json) { "Resolved literal input disagrees with configuration" }
            resolved.add(field, json)
        }
        val errors = ExtensionStandard.validateConfiguration(descriptor, resolved)
        require(errors.isEmpty()) { "Resolved input violates configuration schema: ${errors.joinToString("; ")}" }
    }
    fun executionOutput(output: String?) {
        if (output == null) return // Deliberate path termination, never an inferred/default edge.
        require(descriptor.getAsJsonArray("ports").any {
            val port = it.asJsonObject
            port["id"].asString == output && port["direction"].asString == "output" && port["channel"].asString == "execution"
        }) { "Undeclared execution output for $id" }
    }
    fun completed(outcome: ExecutionOutcome.Completed) {
        executionOutput(outcome.output)
        context(outcome.values, "produces")
    }
    fun output(value: EntryValue) {
        val ports = descriptor.getAsJsonArray("ports").filter { it.asJsonObject["channel"].asString == "value" && it.asJsonObject["direction"].asString == "output" }
        require(ports.size == 1 && matches(value, ports.single().asJsonObject["type"])) { "Value result type mismatch for $id" }
    }
    private fun matches(value: EntryValue?, type: JsonElement): Boolean = when (type.asJsonObject["kind"].asString) {
        "boolean" -> value is EntryValue.BooleanValue
        "integer" -> value is EntryValue.IntegerValue
        "decimal" -> value is EntryValue.DecimalValue
        "string" -> value is EntryValue.StringValue
        "structured" -> value is EntryValue.StructuredValue && value.typeId == type.asJsonObject["target"].asString && ExtensionStandard.validateStructuredValue(type.asJsonObject["schema"], value.value).isEmpty()
        "reference" -> value is EntryValue.ReferenceValue && value.kind == type.asJsonObject["target"].asString
        else -> false
    }
}

internal fun runtimeDefinitions(extensions: List<LoadedExtension>, bindings: ModuleBindings): Map<String, RuntimeDefinition> = extensions.flatMap { extension ->
    extension.artifact.manifest().getAsJsonArray("entries").map {
        val descriptor = it.asJsonObject
        val lifecycle = descriptor.getAsJsonObject("lifecycle")
        require(lifecycle["thread"].asString != "async") { "Async extension execution is not supported by this host contract yet" }
        when (lifecycle["effect"].asString) {
            "none", "ephemeral" -> Unit
            "at-most-once" -> {
                val contract = extension.artifact.contracts.singleOrNull { it.id == lifecycle["contract"].asString }
                require(descriptor["family"].asString in setOf("action", "behavior") && lifecycle["thread"].asString == "server" &&
                    contract != null && bindings.supportsAtMostOnce(contract)) {
                    "At-most-once actions require their exact typed module operation contract"
                }
            }
            else -> throw IllegalArgumentException("Replay-safe extension effects require a durable recovery contract")
        }
        require(descriptor.getAsJsonArray("scopes").all { it.asString in setOf("player", "server") }) { "Unsupported execution scope" }
        val id = descriptor["id"].asString
        id to RuntimeDefinition(extension, extension.entries.getValue(id), descriptor)
    }
}.toMap()
