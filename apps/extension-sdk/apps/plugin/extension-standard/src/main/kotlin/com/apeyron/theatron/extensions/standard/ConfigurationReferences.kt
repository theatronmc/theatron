package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement

/** A reference's identity is independent of its presentation or current availability. */
data class ConfigurationReference(val kind: String, val key: String)

object ConfigurationReferences {
    /** Requires an admitted schema; configuration is shape-validated before traversal. */
    @JvmStatic fun collect(entry: JsonElement, configuration: JsonElement): Set<ConfigurationReference> {
        val errors = ExtensionStandard.validateConfiguration(entry, configuration)
        require(errors.isEmpty()) { errors.joinToString("; ") }
        val schema = entry.obj()["configuration"]
        val nodes = schema.items("nodes").associateBy { it.text("id") }
        val references = mutableSetOf<ConfigurationReference>()
        fun visit(id: String, value: JsonElement) {
            val node = nodes.getValue(id)
            when (node.text("kind")) {
                "reference" -> references.add(ConfigurationReference(value.text("kind"), value.text("key")))
                "object" -> for (field in node.items("fields")) value.obj()[field.text("key")]?.let { visit(field.text("schema"), it) }
                "list" -> value.asJsonArray.forEach { visit(node.text("items"), it) }
                "choice" -> visit(node.items("variants").first { it.text("key") == value.text("tag") }.text("schema"), value.obj()["value"])
            }
            require(references.size <= 128) { "Too many resource references" }
        }
        visit(schema.text("root"), configuration)
        return references.toSet()
    }
}
