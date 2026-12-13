package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonObject

/** Wire integrity only. This does not admit artifacts or approve executable topology/context. */
object PublicationWire {
    enum class Kind(val root: String) {
        DEPENDENCY_LOCK("dependencyLock"), COMPILED_GRAPH("compiledGraph"),
        PUBLICATION_LOCK("publicationLock"), PUBLISHED_GRAPH("publishedGraph")
    }

    @JvmStatic fun validate(input: JsonElement, kind: Kind): List<String> {
        val errors = StandardGrammar.validate(input, kind.root).toMutableList()
        if (errors.isNotEmpty()) return errors
        fun fail(message: String) { if (errors.size < 64) errors.add(message) }
        fun unique(values: List<String>) = values.distinct().size == values.size
        fun lock(value: JsonElement) {
            val releases = value.items("releases")
            if (!unique(releases.map { it.text("releaseId") }) || !unique(releases.map { it.text("extensionId") }) ||
                !unique(value.items("modules").map { it.text("id") })) fail("Duplicate installation identity")
            val roots = value.items("roots").map { it.asString }
            if (roots.any { root -> releases.none { it.text("releaseId") == root } }) fail("Root missing from lock")
            if (roots.isEmpty() && (releases.isNotEmpty() || value.items("modules").isNotEmpty())) fail("Empty selection has dependencies")
        }
        fun graph(value: JsonElement) {
            val nodes = value.items("nodes")
            val ids = nodes.map { it.text("id") }.toSet()
            if (ids.size != nodes.size) fail("Duplicate graph node identity")
            if (value.items("executionOrder").any { it.asString !in ids }) fail("Execution order names missing node")
            if (nodes.sumOf { it.items("execution").size + it.items("inputs").size } > 1024) fail("Graph exceeds 1024 edges")
            for (node in nodes) {
                if (!unique(node.items("inputs").map { it.text("context") })) fail("Duplicate input context binding")
                if ((node.items("execution") + node.items("inputs")).any { it.text("node") !in ids }) fail("Graph edge names missing node")
            }
        }
        when (kind) {
            Kind.DEPENDENCY_LOCK -> lock(input)
            Kind.COMPILED_GRAPH -> graph(input)
            Kind.PUBLICATION_LOCK -> {
                val dependencyLock = input.obj()["dependencyLock"]
                lock(dependencyLock)
                val localIds = input.items("localExtensions").map { it.text("id") }
                val releaseIds = dependencyLock.items("releases").map { it.text("extensionId") }.toSet()
                if (!unique(localIds) || localIds.any { it in releaseIds }) fail("Duplicate local extension identity")
                val keys = input.items("resources").map { it.text("kind") to it.text("key") }
                if (keys.distinct().size != keys.size) fail("Duplicate frozen resource identity")
                val body = input.deepCopy().obj().apply { remove("lockSha256") }
                if (CanonicalJson.digest(body) != input.text("lockSha256")) fail("Publication lock digest mismatch")
            }
            Kind.PUBLISHED_GRAPH -> {
                graph(input.obj()["compiled"])
                if (CanonicalJson.digest(input.obj()["compiled"]) != input.text("graphSha256")) fail("Compiled graph digest mismatch")
            }
        }
        return errors
    }

    /** Detach validated data from the caller. Callers own the returned tree, never a shared cache. */
    @JvmStatic fun read(input: JsonElement, kind: Kind): JsonObject {
        val errors = validate(input, kind)
        require(errors.isEmpty()) { errors.joinToString("; ") }
        return input.deepCopy().obj()
    }
}
