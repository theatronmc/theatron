package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.standard.*
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/** Requalify one retained graph against its original code pins and current module-owned identities. */
object RetainedPublicationQualification {
    @JvmStatic @JvmOverloads fun qualify(lockBody: JsonObject, graphBody: JsonObject, installed: List<VerifiedArtifact>,
        platform: HostPlatform, contracts: Set<ContractVersion>, local: List<VerifiedArtifact> = emptyList(),
        resolve: (Set<ConfigurationReference>) -> Map<ConfigurationReference, String>): JsonObject {
        val original = PublicationWire.read(lockBody, PublicationWire.Kind.PUBLICATION_LOCK)
        val graph = PublicationWire.read(graphBody, PublicationWire.Kind.PUBLISHED_GRAPH)
        admission(graph["lockSha256"] == original["lockSha256"], "publication.lock-binding") { "Retained graph differs from its original publication lock" }
        val ids = original.getAsJsonObject("dependencyLock").getAsJsonArray("releases").map { it.asJsonObject["extensionId"].asString }.toSet()
        val pinned = installed.filter { it.id in ids }
        val localPins = original.getAsJsonArray("localExtensions")?.map { it.asJsonObject }.orEmpty()
        val matched = local.filter { artifact -> localPins.any { PublicationQualification.matchesLocalPin(artifact, it) } }
        val descriptors = (pinned + matched).flatMap { it.manifest().getAsJsonArray("entries").map { entry -> entry.asJsonObject } }.associateBy { it["id"].asString }
        val references = graph.getAsJsonObject("compiled").getAsJsonArray("nodes").flatMap {
            val node = it.asJsonObject
            val descriptor = descriptors[node["entryId"].asString] ?: throw IllegalArgumentException("Retained entry is no longer installed")
            ConfigurationReferences.collect(descriptor, node["configuration"])
        }.toSet()
        // Other graphs from that publication need not remain available. Only this program's
        // dependencies are retained; the normal qualifier still requires exact coverage.
        val lock = original.deepCopy()
        lock.add("resources", JsonArray().apply {
            original.getAsJsonArray("resources").filter {
                ConfigurationReference(it.asJsonObject["kind"].asString, it.asJsonObject["key"].asString) in references
            }.forEach { add(it.deepCopy()) }
        })
        lock.remove("lockSha256"); lock.addProperty("lockSha256", CanonicalJson.digest(lock))
        graph.add("lockSha256", lock["lockSha256"])
        return PublicationQualification.qualify(lock, mapOf("retained" to graph), pinned, platform, contracts, resolve(references), matched)
            .graphs().getValue("retained")
    }
}
