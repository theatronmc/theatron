package com.apeyron.theatron.extensions.host

import com.google.gson.JsonObject
import java.util.Collections

data class HostPlatform(val target: String, val javaRelease: Int)

data class ContractVersion(val id: String, val version: String) {
    /**
     * Whether this provided contract serves an extension's [pinId]@[pinVersion] (ADR-0114, amended
     * 2026-09-18): a contract's minor only adds to its surface, so a newer minor of the same major
     * serves an older pin. Caret semantics, as the engine resolves them: a 0.x minor is breaking.
     */
    fun serves(pinId: String, pinVersion: String): Boolean {
        if (id != pinId) return false
        val provided = parts(version) ?: return false
        val pinned = parts(pinVersion) ?: return false
        val compatible = when {
            pinned[0] > 0 -> provided[0] == pinned[0]
            pinned[1] > 0 -> provided[0] == 0 && provided[1] == pinned[1]
            else -> provided[0] == 0 && provided[1] == 0 && provided[2] == pinned[2]
        }
        return compatible && (0..2).firstOrNull { provided[it] != pinned[it] }.let { it == null || provided[it] > pinned[it] }
    }

    fun serves(pin: ContractVersion) = serves(pin.id, pin.version)

    private companion object {
        fun parts(value: String): List<Int>? =
            value.split('.').takeIf { it.size == 3 }?.map { it.toIntOrNull()?.takeIf { part -> part >= 0 } ?: return null }
    }
}

/** Whether any contract in [provided] serves [pin]. */
fun Collection<ContractVersion>.serves(pin: ContractVersion) = any { it.serves(pin) }

class AdmissionException(val code: String, message: String, cause: Throwable? = null) :
    IllegalArgumentException("$code: $message", cause)

internal fun admission(condition: Boolean, code: String, message: () -> String) {
    if (!condition) throw AdmissionException(code, message())
}

/** Owns verified bytes; callers cannot mutate either metadata or bytes after admission. */
class VerifiedArtifact internal constructor(
    val id: String,
    val version: String,
    val runtimeClass: String,
    val artifactSha256: String,
    val manifestSha256: String,
    manifest: JsonObject,
    entries: Map<String, ByteArray>,
    dependencies: List<ContractVersion>,
    contracts: List<ContractVersion>,
    entryIds: Set<String>,
    val platform: HostPlatform,
    providers: List<ProviderRequirement> = emptyList(),
) {
    val expandedSizeBytes: Int = entries.values.sumOf { it.size }
    private val definition = manifest.deepCopy()
    private val content = entries.mapValues { it.value.copyOf() }
    val dependencies: List<ContractVersion> = Collections.unmodifiableList(dependencies.toList())
    val contracts: List<ContractVersion> = Collections.unmodifiableList(contracts.toList())
    val entryIds: Set<String> = Collections.unmodifiableSet(entryIds.toSet())
    /** The Paper plugins the manifest declares it calls. */
    val providers: List<ProviderRequirement> = Collections.unmodifiableList(providers.toList())
    fun manifest(): JsonObject = definition.deepCopy()
    fun resource(name: String): ByteArray? = content[name]?.copyOf()
    fun resourceNames(): Set<String> = content.keys.toSet()
}
