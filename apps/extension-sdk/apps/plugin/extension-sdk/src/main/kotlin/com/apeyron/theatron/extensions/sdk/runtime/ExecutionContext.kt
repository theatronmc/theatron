package com.apeyron.theatron.extensions.sdk.runtime

import com.google.gson.JsonObject
import java.util.UUID
import java.util.Collections

/** Public module contracts have a stable ID, exact version and one host-owned JVM type. */
data class ContractKey<T : Any>(val id: String, val version: String, val type: Class<T>) {
    init {
        require(id.matches(Regex("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}")))
        require(version.matches(Regex("(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})")))
    }
}

interface ModuleContracts {
    fun <T : Any> require(key: ContractKey<T>): T
}

/** Trusted module-owned synchronous reads: no I/O, mutation, callbacks or resource acquisition.
 * The marker describes an audited API surface; it is not a sandbox for arbitrary JVM code.
 */
interface ReadOnlyModuleContract

interface ReadOnlyModuleContracts {
    fun <T : ReadOnlyModuleContract> require(key: ContractKey<T>): T
}

interface EvaluationContext {
    /** Revocable read handles; evaluation handles expire when the evaluator returns. */
    val reads: ReadOnlyModuleContracts
    /** Null is a server occurrence with no attributed player; never a synthetic UUID. */
    val playerId: UUID?
    val generation: Long
    /** A detached configuration copy; changes do not mutate published definitions. */
    fun configuration(): JsonObject
    val values: Map<String, EntryValue>
}

interface SubscriptionContext {
    fun configuration(): JsonObject
    val generation: Long
    val contracts: ModuleContracts
}

interface ExecutionContext : EvaluationContext {
    val contracts: ModuleContracts
    /** Register immediately after acquisition. Retired scopes close resources immediately. */
    fun own(resource: AutoCloseable)
    /** Cancellable tick delay, resuming through the host-owned server scheduler. */
    suspend fun pauseTicks(ticks: Long)
    /** Emit a detached branch from a graph-owned, effect-free managed behavior.
     * At most 64 emissions per execution. This admits downstream work; it does not await it.
     * Timed emissions are transient and are cancelled on retirement, not replayed after restart.
     */
    fun emit(output: String, values: Map<String, EntryValue> = emptyMap())
    /** Await module completion without blocking Paper. Retirement cancels only the wait;
     * an operation already accepted by its module may still commit. Resumption uses the host scheduler.
     */
    suspend fun <T> awaitCompletion(completion: java.util.concurrent.CompletionStage<T>): T
}

class EventOccurrence(val playerId: UUID?, val output: String, values: Map<String, EntryValue>) {
    val values = snapshotEntryValues(values)
    init { require(output.matches(Regex("[a-z][a-zA-Z0-9_]{0,63}"))) }
}

internal fun snapshotEntryValues(values: Map<String, EntryValue>): Map<String, EntryValue> {
    val detached = values.toMap()
    require(detached.size <= 64)
    require(detached.keys.all { it.matches(Regex("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}")) })
    return Collections.unmodifiableMap(detached)
}

sealed interface EntryValue {
    /** Owns bounded canonical bytes, never a caller's mutable Gson tree. */
    class StructuredValue(val typeId: String, value: com.google.gson.JsonElement) : EntryValue {
        private val canonical: String
        init {
            require(typeId.length <= 128 && typeId.matches(Regex("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}")))
            require(value.isJsonObject) { "Structured values require a container" }
            canonical = com.apeyron.theatron.extensions.standard.CanonicalJson.encode(value)
            require(canonical.toByteArray(Charsets.UTF_8).size <= 16_384) { "Structured value byte budget exceeded" }
        }
        val value: com.google.gson.JsonElement get() = com.google.gson.JsonParser.parseString(canonical)
        override fun equals(other: Any?): Boolean = other is StructuredValue && typeId == other.typeId && canonical == other.canonical
        override fun hashCode(): Int = 31 * typeId.hashCode() + canonical.hashCode()
    }
    data class BooleanValue(val value: Boolean) : EntryValue
    data class IntegerValue(val value: Long) : EntryValue {
        init { require(value in -9_007_199_254_740_991L..9_007_199_254_740_991L) }
    }
    data class DecimalValue(val value: String) : EntryValue {
        init { require(value.matches(Regex("-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,9})?"))) }
    }
    data class StringValue(val value: String) : EntryValue {
        init { require(value.length <= 4096) }
    }
    data class ReferenceValue(val kind: String, val key: String) : EntryValue {
        init { require(kind.matches(Regex("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}")) && key.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,511}"))) }
    }
}
