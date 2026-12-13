package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonObject

/** Semantic validation against descriptors from an admitted closure; never a substitute for artifact admission. */
object GraphPreflight {
    @JvmStatic fun validate(input: JsonElement, admittedEntries: Map<String, JsonObject>): List<String> {
        val errors = PublicationWire.validate(input, PublicationWire.Kind.COMPILED_GRAPH).toMutableList()
        if (errors.isNotEmpty()) return errors
        val fail: (String) -> Unit = { if (errors.size < 64) errors.add(it) }
        for (node in input.items("nodes")) {
            val entry = admittedEntries[node.text("entryId")]
            if (entry == null) { fail("${node.text("id")}: Entry is not admitted"); continue }
            val grammar = StandardGrammar.validate(entry, "entry")
            if (grammar.isNotEmpty()) { grammar.forEach(fail); continue }
            if (entry.text("id") != node.text("entryId") || entry["revision"] != node.obj()["revision"] ||
                CanonicalJson.digest(entry) != node.text("entrySha256")) fail("${node.text("id")}: Entry identity changed")
            val lifecycle = entry["lifecycle"]
            val supportedEffect = lifecycle.text("effect") in setOf("none", "ephemeral") ||
                (lifecycle.text("effect") == "at-most-once" && entry.text("family") in setOf("action", "behavior") && lifecycle.text("thread") == "server")
            if (entry.items("scopes").any { it.asString !in setOf("player", "server") } || lifecycle.text("thread") == "async" ||
                !supportedEffect) fail("${node.text("id")}: Unsupported runtime profile")
            ExtensionStandard.validateConfiguration(entry, node.obj()["configuration"]).forEach(fail)
        }
        if (errors.isNotEmpty()) return errors
        val model = graphTopology(input, admittedEntries, fail) ?: return errors
        validateGraphContext(model, fail)
        return errors
    }
}
