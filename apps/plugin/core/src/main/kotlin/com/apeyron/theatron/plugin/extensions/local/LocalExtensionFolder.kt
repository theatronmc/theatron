package com.apeyron.theatron.plugin.extensions.local

import com.apeyron.theatron.extensions.host.AdmissionException
import com.apeyron.theatron.extensions.host.ArtifactAdmission
import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.ContractVersion
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.host.VerifiedArtifact
import com.apeyron.theatron.extensions.host.serves
import com.apeyron.theatron.extensions.standard.CanonicalJson
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path

/** A jar of the local folder the server does not load; [id] is null when its manifest could not be read. */
data class LocalRefusal(val file: String, val id: String?, val reason: Reason, val detail: String) {
    enum class Reason(val wireName: String) {
        DUPLICATE_ID("duplicate_id"),
        RESERVED_ID("reserved_id"),
        VERIFICATION_FAILED("verification_failed"),
        DEPENDENCY_UNRESOLVED("dependency_unresolved"),
        DEPENDENCY_CYCLE("dependency_cycle"),
        LOAD_FAILED("load_failed"),
        SIZE_LIMIT("size_limit"),
    }
}

/** What one scan of the local folder found, by file name. */
class LocalScan(val verified: Map<String, VerifiedArtifact>, val refused: List<LocalRefusal>)

/**
 * Locally developed extensions: jars an operator drops in `extensions/local/`. Each one passes the
 * host's own verification (runtime descriptor, manifest, target, archive rules); nothing vouches for
 * it beyond that, and nothing here sends it anywhere.
 */
object LocalExtensionFolder {
    /** The namespace of first-party extensions: no local jar may use it for its ID. */
    const val RESERVED_NAMESPACE = "theatron:"

    /** Reads and verifies every jar; I/O only, no class loading. */
    @JvmStatic fun scan(folder: Path, platform: HostPlatform): LocalScan {
        if (!Files.isDirectory(folder, NOFOLLOW_LINKS)) return LocalScan(emptyMap(), emptyList())
        val jars = Files.list(folder).use { files ->
            files.filter { it.fileName.toString().endsWith(".jar") && Files.isRegularFile(it, NOFOLLOW_LINKS) }
                .sorted().toList()
        }
        val limit = LocalExtensionLimits.EXTENSIONS
        val refused = jars.drop(limit).map {
            LocalRefusal(it.fileName.toString(), null, LocalRefusal.Reason.SIZE_LIMIT, "more than $limit local jars")
        }.toMutableList()
        val verified = linkedMapOf<String, VerifiedArtifact>()
        var manifestBytes = 0L
        var expandedBytes = 0L
        for (jar in jars.take(limit)) {
            val name = jar.fileName.toString()
            val artifact = try { ArtifactVerifier.verifyLocal(jar, platform) }
                catch (failure: AdmissionException) {
                    refused.add(LocalRefusal(name, null, LocalRefusal.Reason.VERIFICATION_FAILED, failure.message ?: failure.code))
                    continue
                }
            if (artifact.id.startsWith(RESERVED_NAMESPACE)) {
                refused.add(LocalRefusal(name, artifact.id, LocalRefusal.Reason.RESERVED_ID,
                    "the $RESERVED_NAMESPACE namespace belongs to first-party extensions"))
                continue
            }
            // The engine accepts a bounded report; what would not fit is refused here instead of sent.
            val bytes = CanonicalJson.encode(artifact.manifest()).toByteArray().size
            if (manifestBytes + bytes > LocalExtensionLimits.MANIFEST_TOTAL_BYTES) {
                refused.add(LocalRefusal(name, artifact.id, LocalRefusal.Reason.SIZE_LIMIT,
                    "the local manifests together exceed ${LocalExtensionLimits.MANIFEST_TOTAL_BYTES} bytes"))
                continue
            }
            if (expandedBytes + artifact.expandedSizeBytes > ArtifactAdmission.MAX_INSTALLATION_BYTES) {
                refused.add(LocalRefusal(name, artifact.id, LocalRefusal.Reason.SIZE_LIMIT,
                    "the local jars together exceed ${ArtifactAdmission.MAX_INSTALLATION_BYTES} expanded bytes"))
                continue
            }
            manifestBytes += bytes
            expandedBytes += artifact.expandedSizeBytes
            verified[name] = artifact
        }
        val counts = verified.values.groupingBy { it.id }.eachCount()
        verified.entries.filter { counts.getValue(it.value.id) > 1 }.forEach { (name, artifact) ->
            refused.add(LocalRefusal(name, artifact.id, LocalRefusal.Reason.DUPLICATE_ID, "another local jar is also ${artifact.id}"))
            verified.remove(name)
        }
        return LocalScan(verified, refused)
    }

    /**
     * Refuses, until none is left, the local extensions that use the `theatron:` namespace or collide with
     * [firstParty] (an extension or entry ID), share an entry ID with another local one, sit in a dependency
     * cycle, or whose dependencies or module contracts do not resolve against the [running] first-party
     * extensions and the other local ones.
     */
    @JvmStatic @JvmOverloads fun resolve(scan: LocalScan, firstParty: List<VerifiedArtifact>, contracts: Set<ContractVersion>,
        running: List<VerifiedArtifact> = firstParty): LocalScan {
        val refused = scan.refused.toMutableList()
        val remaining = LinkedHashMap(scan.verified)
        fun refuse(name: String, reason: LocalRefusal.Reason, detail: String) {
            refused.add(LocalRefusal(name, remaining.getValue(name).id, reason, detail))
            remaining.remove(name)
        }
        val reservedIds = firstParty.map { it.id }.toSet()
        val reservedEntries = firstParty.flatMap { it.entryIds }.toSet()
        remaining.entries.toList().forEach { (name, artifact) ->
            when {
                artifact.id.startsWith(RESERVED_NAMESPACE) ->
                    refuse(name, LocalRefusal.Reason.RESERVED_ID, "the $RESERVED_NAMESPACE namespace belongs to first-party extensions")
                artifact.id in reservedIds -> refuse(name, LocalRefusal.Reason.RESERVED_ID, "the engine distributes ${artifact.id}")
                artifact.entryIds.any { it in reservedEntries } ->
                    refuse(name, LocalRefusal.Reason.RESERVED_ID, "an entry ID belongs to a first-party extension")
            }
        }
        val ownedEntries = mutableSetOf<String>()
        remaining.entries.sortedBy { it.key }.forEach { (name, artifact) ->
            if (artifact.entryIds.any { it in ownedEntries }) {
                refuse(name, LocalRefusal.Reason.DUPLICATE_ID, "an entry ID belongs to another local extension")
            } else {
                ownedEntries.addAll(artifact.entryIds)
            }
        }
        cycles(remaining.values).forEach { id ->
            val name = remaining.entries.first { it.value.id == id }.key
            refuse(name, LocalRefusal.Reason.DEPENDENCY_CYCLE, "$id depends on itself through its local dependencies")
        }
        do {
            val loadable = (running + remaining.values).associateBy { it.id }
            val unresolved = remaining.entries.mapNotNull { (name, artifact) ->
                val dependency = artifact.dependencies.firstOrNull { loadable[it.id]?.version != it.version }
                val contract = artifact.contracts.firstOrNull { !contracts.serves(it) }
                when {
                    dependency != null && dependency.id in reservedIds && running.none { it.id == dependency.id } ->
                        name to "needs ${dependency.id}, which is not running"
                    dependency != null -> name to "needs ${dependency.id}@${dependency.version}"
                    contract != null -> name to "needs module ${contract.id}@${contract.version}"
                    else -> null
                }
            }
            unresolved.forEach { (name, detail) -> refuse(name, LocalRefusal.Reason.DEPENDENCY_UNRESOLVED, detail) }
        } while (unresolved.isNotEmpty())
        return LocalScan(remaining, refused)
    }

    /** The IDs of [artifacts] that reach themselves through dependencies among [artifacts]. */
    private fun cycles(artifacts: Collection<VerifiedArtifact>): Set<String> {
        val byId = artifacts.associateBy { it.id }
        fun reaches(from: String, target: String): Boolean {
            val seen = mutableSetOf<String>()
            val stack = ArrayDeque(byId.getValue(from).dependencies.map { it.id })
            while (stack.isNotEmpty()) {
                val next = stack.removeLast()
                if (next == target) return true
                if (seen.add(next)) byId[next]?.dependencies?.forEach { stack.addLast(it.id) }
            }
            return false
        }
        return byId.keys.filter { reaches(it, it) }.toSet()
    }
}
