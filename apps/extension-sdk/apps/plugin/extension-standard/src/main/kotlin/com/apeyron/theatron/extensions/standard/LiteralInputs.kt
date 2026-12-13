package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement

/** Mirrors the standard binding rules without reflecting configuration classes. */
internal object LiteralInputs {
    fun validate(entry: JsonElement): List<String> {
        val errors = mutableListOf<String>()
        val configuration = entry.obj()["configuration"]
        val nodes = configuration.items("nodes").associateBy { it.text("id") }
        val rootId = configuration.text("root")
        val root = nodes[rootId]
        val bound = mutableSetOf<String>()
        for (port in entry.items("ports")) {
            val key = port.optionalText("literalField") ?: continue
            if (!bound.add(key)) errors.add("Literal field must bind exactly one input")
            val field = if (root?.text("kind") == "object") root.items("fields").find { it.text("key") == key } else null
            val schema = field?.let { nodes[it.text("schema")] }
            val kind = schema?.text("kind")?.let { if (it == "enum") "string" else it }
            val type = port.obj()["type"]
            if (port.text("direction") != "input" || port.text("channel") == "execution" || port.optionalText("context") == null || type == null)
                errors.add("Literal fields require typed context-bound inputs")
            if (field == null || field.obj()["required"].asBoolean || schema == null || kind != type?.text("kind") || kind !in setOf("boolean", "integer", "decimal", "string", "reference"))
                errors.add("Literal input must bind an optional root field of the same runtime type")
            if (schema?.text("kind") == "reference" && schema.text("target") != type?.optionalText("target"))
                errors.add("Literal reference target must match input target")
            if (schema?.text("kind") == "string" && schema.obj()["maxLength"].asInt > 4096)
                errors.add("Literal string exceeds the runtime value budget")
        }
        for (constraint in entry.items("constraints")) {
            if (constraint.text("schema") == rootId && (constraint.text("left") in bound || constraint.text("right") in bound))
                errors.add("Configuration constraints cannot depend on provider-bound fields; use typed condition entries")
        }
        for (control in entry.obj()["presentation"].items("controls")) {
            if (control.text("schema") == rootId && control.obj()["visibleWhen"]?.text("field") in bound)
                errors.add("Editor visibility cannot depend on a runtime provider value")
        }
        return errors
    }
}
