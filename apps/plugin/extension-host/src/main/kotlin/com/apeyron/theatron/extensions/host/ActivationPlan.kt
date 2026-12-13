package com.apeyron.theatron.extensions.host

/** Complete-set admission: no extension starts before every dependency and contract resolves. */
object ActivationPlan {
    const val MAX_EXTENSIONS = 128

    /** [external]: extensions already loaded, which [artifacts] may depend on but which this plan does not order or load. */
    @JvmStatic @JvmOverloads fun resolve(artifacts: List<VerifiedArtifact>, availableContracts: Set<ContractVersion>,
        external: List<VerifiedArtifact> = emptyList()): List<VerifiedArtifact> {
        admission(artifacts.size <= MAX_EXTENSIONS, "plan.limit") { "Too many installed extensions" }
        admission(artifacts.sumOf { it.expandedSizeBytes.toLong() } <= ArtifactAdmission.MAX_INSTALLATION_BYTES, "plan.byte-limit") { "Installation exceeds expanded byte budget" }
        val byId = artifacts.associateBy { it.id }
        admission(byId.size == artifacts.size, "extension.duplicate") { "Duplicate extension ID" }
        val entryOwners = mutableMapOf<String, String>()
        for (artifact in artifacts.sortedBy { it.id }) {
            for (entry in artifact.entryIds.sorted()) {
                val previous = entryOwners.putIfAbsent(entry, artifact.id)
                admission(previous == null, "entry.duplicate") { "$entry belongs to both $previous and ${artifact.id}" }
            }
            for (contract in artifact.contracts) {
                admission(availableContracts.serves(contract), "contract.unavailable") { "${artifact.id} requires ${contract.id}@${contract.version}" }
            }
            for (dependency in artifact.dependencies) {
                val found = byId[dependency.id] ?: external.firstOrNull { it.id == dependency.id }
                admission(found != null, "dependency.missing") { "${artifact.id} requires ${dependency.id}" }
                admission(found!!.version == dependency.version, "dependency.version") { "${artifact.id} requires ${dependency.id}@${dependency.version}" }
            }
        }
        val complete = mutableSetOf<String>()
        val active = mutableSetOf<String>()
        val ordered = mutableListOf<VerifiedArtifact>()
        fun visit(id: String) {
            if (id in complete) return
            admission(active.add(id), "dependency.cycle") { "Dependency cycle includes $id" }
            val artifact = byId.getValue(id)
            artifact.dependencies.filter { it.id in byId }.sortedBy { it.id }.forEach { visit(it.id) }
            active.remove(id)
            complete.add(id)
            ordered.add(artifact)
        }
        byId.keys.sorted().forEach(::visit)
        return ordered.toList()
    }

    /** [blocked] and every extension that depends on one of them, directly or transitively. */
    @JvmStatic fun dependents(artifacts: List<VerifiedArtifact>, blocked: Set<String>): Set<String> {
        val result = blocked.toMutableSet()
        do {
            val added = artifacts.filter { it.id !in result && it.dependencies.any { dependency -> dependency.id in result } }
            added.forEach { result.add(it.id) }
        } while (added.isNotEmpty())
        return result
    }
}
