package com.apeyron.theatron.plugin.extensions.publication

import com.apeyron.theatron.extensions.host.lifecycle.HostScheduler
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram
import com.google.gson.JsonObject
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage
import java.util.UUID

/** Primary-thread ownership. Installed code outlives each compensatable publication. */
internal class PublishedGraphPrograms(private val scheduler: HostScheduler) {
    data class WithheldGraph(val entries: Set<String>, val extensions: Set<String>)

    internal class ProgramSet(
        val runtime: RuntimeGeneration?,
        val programs: MutableList<RuntimeGraphProgram> = mutableListOf(),
        val callable: MutableMap<String, JsonObject> = mutableMapOf(),
        val invocations: MutableSet<RuntimeGraphProgram> = mutableSetOf(),
        val qualifyRetained: ((com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program) -> JsonObject)? = null,
        val unavailableEntries: () -> Set<String> = { emptySet() },
    ) {
        val skipped: MutableSet<String> = sortedSetOf()
        val keys: MutableMap<RuntimeGraphProgram, String> = mutableMapOf()
        val entries: MutableMap<String, Set<String>> = mutableMapOf()
        var withheld: Map<String, WithheldGraph> = emptyMap()

        fun blocked(key: String, unavailable: Set<String> = unavailableEntries()) = entries[key].orEmpty().any { it in unavailable }

        /** Drops programs a disabled provider retired; any other closed program fails with [message]. */
        fun dropRetired(message: String) {
            val unavailable = unavailableEntries()
            for (program in programs.filter { it.closed }) {
                val key = keys.getValue(program)
                check(blocked(key, unavailable)) { message }
                skipped.add(key)
            }
            programs.removeAll { it.closed }
        }
    }
    private var current = ProgramSet(null)

    fun skippedGraphs(): Set<String> {
        scheduler.assertServerThread()
        val owner = current
        val unavailable = owner.unavailableEntries()
        return owner.skipped + owner.programs.filter { it.closed }.mapNotNull { owner.keys[it] }.filter { owner.blocked(it, unavailable) } +
            owner.callable.keys.filter { owner.blocked(it, unavailable) }
    }

    /** Each skipped graph with the entries it uses. */
    fun skippedGraphEntries(): Map<String, Set<String>> {
        val owner = current
        return skippedGraphs().associateWith { owner.entries[it].orEmpty() }
    }

    fun withheldGraphExtensions(): Map<String, Set<String>> {
        scheduler.assertServerThread()
        return current.withheld.mapValues { it.value.extensions }
    }

    /** Whether any published graph, running or callable, uses one of [entries]. */
    fun usesEntries(entries: Set<String>): Boolean {
        scheduler.assertServerThread()
        return current.entries.values.any { used -> used.any { it in entries } }
    }

    /** Captures ownership without allocating programs, subscribing or invoking extension code. */
    fun prepare(runtime: RuntimeGeneration?, graphs: Map<String, JsonObject>, callableKeys: Set<String> = emptySet(), qualifyRetained: ((com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program) -> JsonObject)? = null,
                unavailableEntries: () -> Set<String> = { emptySet() }, withheld: Map<String, WithheldGraph> = emptyMap(),
                requireQualified: () -> Unit): Transition {
        scheduler.assertServerThread()
        require(graphs.size <= 2048 && graphs.keys.count { it !in callableKeys } <= 32 && (graphs.isEmpty() || runtime != null))
        require(graphs.keys.containsAll(callableKeys)) { "Callable graph is missing from the qualified publication" }
        val copied = graphs.toSortedMap().mapValues { it.value.deepCopy() }
        val next = ProgramSet(runtime, callable = copied.filterKeys { it in callableKeys }.toMutableMap(), qualifyRetained = qualifyRetained,
            unavailableEntries = unavailableEntries)
        next.skipped.addAll(withheld.keys)
        next.entries.putAll(withheld.mapValues { it.value.entries })
        next.withheld = withheld.toMap()
        return Transition(current, next, copied.filterKeys { it !in callableKeys }, requireQualified)
    }

    fun accepts(key: String): Boolean {
        scheduler.assertServerThread()
        return current.runtime?.active == true && current.callable.containsKey(key) && !current.blocked(key) && current.invocations.size < 32
    }

    /** Reads a callable root of the active publication; allocates no program and runs no extension code. */
    fun eventEntry(key: String, eventNodeId: String): String? {
        scheduler.assertServerThread()
        val owner = current
        if (owner.runtime?.active != true || owner.blocked(key)) return null
        val nodes = owner.callable[key]?.getAsJsonArray("nodes") ?: return null
        return nodes.map { it.asJsonObject }.singleOrNull { it["id"]?.asString == eventNodeId }?.get("entryId")?.asString
    }

    /** Only published, qualified graphs can be called. Programs are allocated for the duration of a call. */
    fun invoke(key: String, eventNodeId: String, occurrence: EventOccurrence, journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal? = null): CompletionStage<Boolean> {
        scheduler.assertServerThread()
        val owner = current
        val graph = owner.callable[key]?.takeUnless { owner.blocked(key) } ?: return CompletableFuture.completedFuture(false)
        return invokeGraph(owner, graph, eventNodeId, occurrence, journal)
    }

    fun invokeRetained(saved: com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program, root: String,
        event: EventOccurrence, journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal): CompletionStage<com.apeyron.theatron.api.flow.FlowInvocationContract.Result> {
        scheduler.assertServerThread()
        val owner = current
        val qualifier = owner.qualifyRetained
        if (qualifier == null || owner.runtime?.active != true || owner.invocations.size >= 32)
            return CompletableFuture.completedFuture(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED)
        val graph = try { qualifier(saved) } catch (_: Exception) {
            return CompletableFuture.completedFuture(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED)
        }
        val unavailable = owner.unavailableEntries()
        if (entryIds(graph).any { it in unavailable })
            return CompletableFuture.completedFuture(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED)
        return invokeGraph(owner, graph, root, event, journal).thenApply {
            if (it) com.apeyron.theatron.api.flow.FlowInvocationContract.Result.COMPLETED else com.apeyron.theatron.api.flow.FlowInvocationContract.Result.FAILED
        }
    }

    private fun invokeGraph(owner: ProgramSet, graph: JsonObject, eventNodeId: String, occurrence: EventOccurrence,
        journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal?): CompletionStage<Boolean> {
        val runtime = owner.runtime ?: return CompletableFuture.completedFuture(false)
        if (!runtime.active || owner.invocations.size >= 32) return CompletableFuture.completedFuture(false)
        val result = CompletableFuture<Boolean>()
        var program: RuntimeGraphProgram? = null
        try {
            program = runtime.prepareGraph("call:" + UUID.randomUUID(), graph.deepCopy())
            owner.invocations.add(program)
            val cancellable = program
            result.whenComplete { _, _ ->
                if (result.isCancelled) scheduler.execute {
                    owner.invocations.remove(cancellable)
                    if (!cancellable.closed) cancellable.close()
                }
            }
            // The call is disposable; flight, charge and bleed belong to its publication.
            // Cancelling this call still retires its effects without touching sibling calls.
            program.stageForInvocation { current === owner && runtime.active && !result.isCancelled }
            program.activate()
            val running = program
            running.invoke(eventNodeId, occurrence, journal).whenComplete { success, error ->
                scheduler.execute {
                    owner.invocations.remove(running)
                    var completed = error == null && success == true && current === owner && runtime.active
                    try { if (!running.closed) running.close() } catch (_: Throwable) { completed = false }
                    result.complete(completed)
                }
            }
        } catch (_: Throwable) {
            program?.let {
                owner.invocations.remove(it)
                try { it.close() } catch (_: Throwable) { /* Failure remains visible to the caller. */ }
            }
            result.complete(false)
        }
        return result
    }

    internal inner class Transition internal constructor(
        private val previous: ProgramSet,
        private val next: ProgramSet,
        private val graphs: Map<String, JsonObject>,
        private val requireQualified: () -> Unit,
    ) {
        private var state = State.PREPARED
        private var compensationFailure: Throwable? = null

        fun apply() {
            scheduler.assertServerThread()
            check(state == State.PREPARED && current === previous) { "Graph publication was superseded" }
            requireQualified()
            check((graphs.isEmpty() && next.callable.isEmpty()) || next.runtime!!.active) { "Graph host is no longer active" }
            state = State.STAGING // A partially staged set belongs to compensation, too.
            val prefix = "publication:" + UUID.randomUUID().toString()
            val unavailable = next.unavailableEntries()
            next.callable.forEach { (key, graph) -> next.entries[key] = entryIds(graph) }
            next.callable.keys.filter { next.blocked(it, unavailable) }.forEach { key -> next.callable.remove(key); next.skipped.add(key) }
            graphs.entries.forEachIndexed { index, (key, graph) ->
                next.entries[key] = entryIds(graph)
                if (next.blocked(key, unavailable)) { next.skipped.add(key); return@forEachIndexed }
                val program = next.runtime!!.prepareGraph("$prefix:$index", graph)
                next.programs.add(program)
                next.keys[program] = key
                program.stage()
            }
            state = State.STAGED
        }

        /** Called only after every participant's durability checks have succeeded. */
        fun finalizePublication() {
            scheduler.assertServerThread()
            check(state == State.STAGED && current === previous) { "Graph publication is not staged or was superseded" }
            requireQualified()
            check((next.programs.isEmpty() && next.callable.isEmpty()) || next.runtime!!.active) { "Graph host was retired during publication" }
            next.dropRetired("A staged graph was retired during publication")
            state = State.SWITCHING
            previous.programs.forEach { it.pause() }
            next.programs.forEach { it.activate() }
            current = next
            state = State.FINALIZED
        }

        /** Also invoked by the coordinator after compensation; only successful ownership retires the old set. */
        fun afterPublish() {
            scheduler.assertServerThread()
            if (state != State.FINALIZED) return
            check(current === next) { "Graph publication was superseded before retirement" }
            state = State.RETIRED
            closeAll(previous.programs + previous.invocations.toList())
        }

        fun compensate() {
            scheduler.assertServerThread()
            if (state == State.COMPENSATED) { compensationFailure?.let { throw it }; return }
            if (state == State.DISCARDED) return
            check(state != State.RETIRED) { "A retired graph publication cannot be compensated" }
            val restore = state == State.SWITCHING || state == State.FINALIZED
            var failure: Throwable? = null
            try { closeAll(next.programs + next.invocations.toList()) } catch (error: Throwable) { failure = error }
            // Always release this candidate, but never replace a newer publication's ownership.
            if (current !== previous && current !== next) {
                val stale = IllegalStateException("Graph publication was superseded before compensation")
                if (failure == null) failure = stale else failure.addSuppressed(stale)
            } else if (restore) {
                try {
                    check((previous.programs.isEmpty() && previous.callable.isEmpty()) || previous.runtime!!.active) { "Previous graph host cannot be restored" }
                    previous.dropRetired("Previous graph program cannot be restored")
                    previous.programs.forEach { it.activate() }
                    current = previous
                } catch (error: Throwable) {
                    if (failure == null) failure = error else failure.addSuppressed(error)
                }
            }
            state = State.COMPENSATED
            compensationFailure = failure
            failure?.let { throw it }
        }

        /** An unapplied participant has no allocated programs and can be discarded off-thread. */
        fun discard() {
            check(state == State.PREPARED || state == State.DISCARDED)
            state = State.DISCARDED
        }
    }

    private enum class State { PREPARED, STAGING, STAGED, SWITCHING, FINALIZED, RETIRED, COMPENSATED, DISCARDED }

    private fun entryIds(graph: JsonObject): Set<String> =
        graph.getAsJsonArray("nodes")?.mapNotNull { it.asJsonObject["entryId"]?.asString }.orEmpty().toSet()

    private fun closeAll(programs: List<RuntimeGraphProgram>) {
        var failure: Throwable? = null
        programs.asReversed().forEach {
            try { it.close() } catch (error: Throwable) {
                if (failure == null) failure = error else failure.addSuppressed(error)
            }
        }
        failure?.let { throw it }
    }
}
