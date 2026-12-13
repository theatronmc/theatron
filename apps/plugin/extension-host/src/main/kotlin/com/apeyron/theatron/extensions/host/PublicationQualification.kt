package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.runtime.EXTENSION_RUNTIME_ABI
import com.apeyron.theatron.extensions.standard.*
import com.google.gson.JsonObject

class QualifiedGraphPublication internal constructor(val lockSha256: String, graphs: Map<String, JsonObject>) {
    private val compiled = graphs.mapValues { it.value.deepCopy() }
    fun graphs(): Map<String, JsonObject> = compiled.mapValues { it.value.deepCopy() }
}

/** Caller supplies a verified sealed snapshot and module-owned identities for its candidate resources. */
object PublicationQualification {
    @JvmStatic @JvmOverloads fun qualify(
        lockBody: JsonObject, publishedGraphs: Map<String, JsonObject>, installed: List<VerifiedArtifact>,
        platform: HostPlatform, availableContracts: Set<ContractVersion>,
        candidateResources: Map<ConfigurationReference, String>,
        local: List<VerifiedArtifact> = emptyList(),
        withheld: Set<String> = emptySet(),
    ): QualifiedGraphPublication {
        val lock = PublicationWire.read(lockBody, PublicationWire.Kind.PUBLICATION_LOCK)
        // The standard names every ABI the engine still delivers; this plugin runs exactly one.
        admission(lock["runtimeAbi"].asInt == EXTENSION_RUNTIME_ABI, "publication.abi") { "Publication was built for another extension runtime ABI" }
        val dependencies = lock.getAsJsonObject("dependencyLock")
        admission(dependencies["target"].asString == platform.target && installed.all { it.platform == platform }, "publication.target") { "Publication differs from admitted host target" }
        val ordered = ActivationPlan.resolve(installed, availableContracts)
        val artifacts = ordered.associateBy { it.id }
        val pins = dependencies.getAsJsonArray("releases").map { it.asJsonObject }
        admission(pins.size == artifacts.size, "publication.artifacts") { "Publication must match the entire installed code set" }
        for (pin in pins) {
            val artifact = artifacts[pin["extensionId"].asString]
            admission(artifact != null && artifact.version == pin["version"].asString && artifact.artifactSha256 == pin["artifactSha256"].asString &&
                artifact.manifestSha256 == pin["manifestSha256"].asString, "publication.artifacts") { "Publication release differs from admitted code" }
        }
        val expectedContracts = installed.flatMap { it.contracts }.toSet()
        val lockedContracts = dependencies.getAsJsonArray("modules").map { ContractVersion(it.asJsonObject["id"].asString, it.asJsonObject["version"].asString) }.toSet()
        admission(expectedContracts == lockedContracts, "publication.contracts") { "Publication module pins differ from admitted closure" }
        val reached = mutableSetOf<String>()
        fun visit(id: String) { if (reached.add(id)) artifacts.getValue(id).dependencies.forEach { visit(it.id) } }
        val releaseIds = pins.associate { it["releaseId"].asString to it["extensionId"].asString }
        dependencies.getAsJsonArray("roots").forEach { visit(releaseIds.getValue(it.asString)) }
        admission(reached == artifacts.keys, "publication.roots") { "Publication contains code outside its rooted dependency closure" }
        admission(publishedGraphs.size in 1..2048 && publishedGraphs.keys.count { !it.startsWith("module:") } <= 32, "publication.graph-limit") { "Publication requires at most 32 subscribed graphs within the shared 2048-node budget" }
        val localPins = lock.getAsJsonArray("localExtensions")?.associate { it.asJsonObject["id"].asString to it.asJsonObject }.orEmpty()
        admission(publishedGraphs.keys.containsAll(withheld), "publication.graph") { "Withheld graph is not part of this publication" }
        admission(local.all { artifact -> artifact.platform == platform && localPins[artifact.id]?.let { matchesLocalPin(artifact, it) } == true },
            "publication.artifacts") { "Local code differs from its publication pin" }
        val descriptors = (installed + local).flatMap { it.manifest().getAsJsonArray("entries").map { entry -> entry.asJsonObject } }.associateBy { it["id"].asString }
        val compiled = linkedMapOf<String, JsonObject>()
        val usedEntries = mutableSetOf<String>(); val references = mutableSetOf<ConfigurationReference>()
        var nodes = 0
        for ((key, body) in publishedGraphs.toSortedMap()) {
            val graph = PublicationWire.read(body, PublicationWire.Kind.PUBLISHED_GRAPH)
            admission(graph["lockSha256"] == lock["lockSha256"], "publication.lock-binding") { "Graphs must bind the same publication lock" }
            val plan = graph.getAsJsonObject("compiled")
            nodes += plan.getAsJsonArray("nodes").size()
            admission(nodes <= 2048, "publication.node-limit") { "Publication exceeds 2048 nodes" }
            if (key in withheld) continue
            val errors = GraphPreflight.validate(plan, descriptors)
            admission(errors.isEmpty(), "publication.graph") { errors.joinToString("; ") }
            for (node in plan.getAsJsonArray("nodes").map { it.asJsonObject }) {
                usedEntries.add(node["entryId"].asString)
                references.addAll(ConfigurationReferences.collect(descriptors.getValue(node["entryId"].asString), node["configuration"]))
            }
            admission(usedEntries.size <= 256 && references.size <= 128, "publication.reference-limit") { "Publication entry/reference budget exceeded" }
            compiled[key] = plan
        }
        val frozen = lock.getAsJsonArray("resources").associate {
            val row = it.asJsonObject
            ConfigurationReference(row["kind"].asString, row["key"].asString) to row["sha256"].asString
        }
        admission(if (withheld.isEmpty()) frozen.keys == references else frozen.keys.containsAll(references),
            "publication.resource-set") { "Frozen resources must cover declared graph references" }
        admission(references.all { reference -> candidateResources[reference] == frozen[reference] }, "publication.resource-identity") {
            "Candidate resource identity is missing or differs from the publication"
        }
        return QualifiedGraphPublication(lock["lockSha256"].asString, compiled)
    }

    @JvmStatic fun matchesLocalPin(artifact: VerifiedArtifact, pin: JsonObject): Boolean =
        artifact.id == pin["id"].asString && artifact.version == pin["version"].asString &&
            artifact.artifactSha256 == pin["artifactSha256"].asString && artifact.manifestSha256 == pin["manifestSha256"].asString
}
