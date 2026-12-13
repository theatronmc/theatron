package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement

internal object EntrySemantics {
    fun validate(entry: JsonElement, modules: Set<String>): List<String> {
        val schema = entry.obj()["configuration"]
        val errors = (ConfigurationSchema.definition(schema) + LiteralInputs.validate(entry)).toMutableList()
        fun fail(message: String) { if (errors.size < 64) errors.add(message) }
        fun unique(values: List<String>) { if (values.distinct().size != values.size) fail("Duplicate identifier") }
        fun type(value: JsonElement) {
            if ((value.text("kind") in setOf("reference", "structured")) != value.obj().has("target")) fail("Reference and structured types require a target identity")
            if ((value.text("kind") == "structured") != value.obj().has("schema")) fail("Only structured types require a schema")
            if (value.text("kind") == "structured") value.obj()["schema"]?.let { shape ->
                errors.addAll(ConfigurationSchema.definition(shape))
                val root = shape.items("nodes").find { it.text("id") == shape.text("root") }
                if (root?.text("kind") != "object") fail("Structured values require an object root")
            }
        }
        val ports = entry.items("ports")
        unique(ports.map { it.text("id") })
        for (section in listOf("consumes", "produces")) {
            unique(entry.items(section).map { it.text("key") })
            entry.items(section).forEach { type(it.obj()["type"]) }
        }
        for (port in ports) {
            if ((port.text("channel") == "execution") == port.obj().has("type")) fail("Port channel/type mismatch")
            port.obj()["type"]?.let(::type)
            if (port.text("channel") == "condition" && port.obj()["type"]?.text("kind") != "boolean") fail("Condition requires boolean")
        }
        val family = entry.text("family"); val lifecycle = entry.obj()["lifecycle"]
        val evaluator = family in setOf("condition", "value")
        val outputs = ports.filter { it.text("direction") == "output" }
        if (evaluator && (outputs.size != 1 || outputs.firstOrNull()?.text("channel") != family)) fail("Evaluator requires exactly one family result")
        if (evaluator && entry.items("produces").size > 1) fail("Evaluator produces at most one result")
        if (family == "event" && (entry.items("consumes").isNotEmpty() || ports.any { it.text("direction") == "input" })) fail("Events cannot consume inputs")
        unique(ports.filter { it.text("direction") == "input" }.mapNotNull { it.optionalText("context") })
        for (port in ports) {
            val binding = port.optionalText("context")
            if (port.text("channel") == "execution") {
                if (binding != null) fail("Execution port cannot bind context")
                continue
            }
            val declarations = entry.items(if (port.text("direction") == "input") "consumes" else "produces")
            if (evaluator && port.text("direction") == "output" && declarations.isEmpty()) {
                if (binding != null) fail("Result context requires produced declaration")
            } else {
                val declaration = declarations.find { it.text("key") == binding }
                if (declaration == null || declaration.obj()["type"] != port.obj()["type"]) fail("Data port requires matching context and type")
            }
        }
        val modes = mapOf("event" to "occurrence", "condition" to "evaluation", "value" to "evaluation", "action" to "action", "behavior" to "managed")
        if (lifecycle.text("mode") != modes[family]) fail("Lifecycle/family mismatch")
        if (lifecycle.text("contract") !in modules) fail("Undeclared lifecycle contract")
        val presentation = entry.obj()["presentation"]
        if (presentation.optionalText("guide")?.let { it !in modules } == true) fail("Undeclared guide")
        if (family in setOf("event", "condition", "value") && lifecycle.text("effect") != "none") fail("Evaluation side effect")
        if (lifecycle.text("thread") == "pure" && lifecycle.text("effect") != "none") fail("Pure side effect")
        if (family in setOf("condition", "value") && ports.any { it.text("channel") == "execution" }) fail("Evaluation execution port")
        fun hasPort(direction: String, channel: String) = ports.any { it.text("direction") == direction && it.text("channel") == channel }
        if (family == "event" && !hasPort("output", "execution")) fail("Invalid event ports")
        if (family in setOf("action", "behavior") && !hasPort("input", "execution")) fail("Missing execution input")
        val nodes = schema.items("nodes").associateBy { it.text("id") }
        val widgets = mapOf("boolean" to "toggle", "integer" to "number", "decimal" to "number", "string" to "text", "enum" to "select", "reference" to "resource", "object" to "group", "list" to "list", "choice" to "choice")
        fun field(parent: JsonElement?, key: String): JsonElement? = if (parent?.text("kind") == "object") nodes[parent.items("fields").find { it.text("key") == key }?.text("schema")] else null
        val portLabels = presentation.obj()["ports"]?.asJsonArray?.toList().orEmpty()
        unique(portLabels.map { it.text("port") })
        for (binding in portLabels) if (ports.none { it.text("id") == binding.text("port") }) fail("Port label requires declared port")
        val variantLabels = presentation.obj()["variants"]?.asJsonArray?.toList().orEmpty()
        unique(variantLabels.map { it.text("schema") + "." + it.text("variant") })
        for (binding in variantLabels) {
            val choice = nodes[binding.text("schema")]
            if (choice?.text("kind") != "choice" || choice.items("variants").none { it.text("key") == binding.text("variant") }) fail("Variant label requires declared choice")
        }
        val enumLabels = presentation.obj()["enumValues"]?.asJsonArray?.toList().orEmpty()
        unique(enumLabels.map { it.text("schema") + "." + it.text("value") })
        for (binding in enumLabels) {
            val enumeration = nodes[binding.text("schema")]
            if (enumeration?.text("kind") != "enum" || enumeration.items("values").none { it.asString == binding.text("value") }) fail("Enum label requires declared enum value")
        }
        unique(presentation.items("controls").map { it.text("schema") + "." + it.text("field") })
        for (control in presentation.items("controls")) {
            val parent = nodes[control.text("schema")]; val node = field(parent, control.text("field"))
            if (node == null || widgets[node.text("kind")] != control.text("widget")) fail("Invalid control binding")
            control.obj()["visibleWhen"]?.let { visibility ->
                val sibling = field(parent, visibility.text("field"))
                if (sibling == null || sibling.text("kind") !in setOf("boolean", "integer", "decimal", "string", "enum") || ConfigurationSchema.value(schema, visibility.obj()["equals"], sibling.text("id")).isNotEmpty()) fail("Invalid visibility binding")
            }
        }
        for (constraint in entry.items("constraints")) {
            val parent = nodes[constraint.text("schema")]
            val left = field(parent, constraint.text("left")); val right = field(parent, constraint.text("right"))
            if (left == null || right == null) { fail("Invalid constraint binding"); continue }
            when (constraint.text("operator")) {
                "less-or-equal" -> if (left.text("kind") != right.text("kind") || left.text("kind") !in setOf("integer", "decimal")) fail("Invalid numeric constraint")
                "equal" -> if (left.text("kind") != right.text("kind") || left.text("kind") !in setOf("boolean", "integer", "decimal", "string", "enum")) fail("Invalid scalar equality")
                "requires" -> if (left.text("kind") != "boolean") fail("Requires expects boolean")
            }
        }
        if (errors.isEmpty()) for ((id, node) in nodes) if (node.obj().has("default")) errors.addAll(ConfigurationSchema.value(schema, node.obj()["default"], id, entry.items("constraints")))
        return errors.take(64)
    }
}
