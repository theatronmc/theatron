package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage

internal class GraphProgram(
    private val id: String, private val plan: GraphPlan, private val runtime: RuntimeGeneration,
    private val scheduler: HostScheduler, private val queue: GraphWorkQueue,
    private val execute: (String, String, UUID?, JsonObject, Map<String, EntryValue>, (ExecutionOutcome) -> Unit, (ExecutionOutcome.Completed) -> Unit) -> AutoCloseable,
    private val subscribe: (String, String, JsonObject, () -> Boolean, (EventOccurrence) -> Unit) -> AutoCloseable,
    private val requireSubscriptionCapacity: () -> Unit,
    private val diagnose: (RuntimeDiagnostic) -> Unit, private val retired: () -> Unit,
) : RuntimeGraphProgram {
    private data class Frame(val values: Map<String, EntryValue>, val outputs: Map<String, Map<String, EntryValue>>)
    /** The extensions whose entries this program runs. */
    val extensionIds: Set<String> = plan.nodes.values.mapTo(linkedSetOf()) { it.definition.extension.artifact.id }
    private val subscriptions = mutableListOf<AutoCloseable>()
    private val occurrences = mutableSetOf<Occurrence>()
    private var staged = false
    private var invocationOnly = false
    private var effectScope = java.util.function.BooleanSupplier { !closed }
    private var serial = 0L
    override var active = false
        private set
    override var closed = false
        private set
    override val occurrenceCount get() = occurrences.size

    override fun stage() {
        scheduler.assertServerThread(); check(!closed && !staged && runtime.active)
        try {
            for ((index, node) in plan.nodes.values.filter { it.event }.withIndex()) subscriptions.add(subscribe(node.definition.id,
                "$id:event$index", node.configuration(), { active && !closed }, { occurrence -> receive(node, occurrence) }))
            staged = true
        } catch (failure: Throwable) { close(); throw failure }
    }
    override fun stageForInvocation() {
        scheduler.assertServerThread(); check(!closed && !staged && runtime.active)
        invocationOnly = true; staged = true
    }
    override fun stageForInvocation(effectScope: java.util.function.BooleanSupplier) {
        stageForInvocation()
        this.effectScope = effectScope
    }
    override fun invoke(eventNodeId: String, occurrence: EventOccurrence, journal: InvocationJournal?): CompletionStage<Boolean> {
        scheduler.assertServerThread()
        val result = CompletableFuture<Boolean>()
        try {
            check(invocationOnly && active && !closed && runtime.active) { "Graph is not accepting module invocations" }
            val node = plan.nodes.getValue(eventNodeId)
            require(node.event) { "Invocation root must be an event" }
            node.definition.executionOutput(occurrence.output)
            node.definition.context(occurrence.values, "produces")
            receive(node, occurrence, result, journal)
        } catch (failure: Exception) {
            report(null, "graph.admission-failed", failure); result.complete(false)
        }
        return result.minimalCompletionStage()
    }
    override fun activate() {
        scheduler.assertServerThread()
        check(!closed && staged && runtime.active)
        if (!invocationOnly) requireSubscriptionCapacity()
        active = true
    }
    // In-flight work remains owned until close. This permits an in-memory publication switch to compensate.
    override fun pause() { scheduler.assertServerThread(); active = false }
    private fun report(node: GraphNodePlan?, code: String, failure: Throwable? = null) {
        diagnose(RuntimeDiagnostic(code, node?.definition?.extension?.artifact?.id ?: "host", node?.definition?.id,
            runtime.generation, "Graph $id: ${failure?.message?.take(1800) ?: code}", failure))
    }
    private fun receive(node: GraphNodePlan, event: EventOccurrence, result: CompletableFuture<Boolean>? = null, journal: InvocationJournal? = null) {
        if (!active || closed || !runtime.active) { result?.complete(false); return }
        var occurrence: Occurrence? = null
        try {
            node.definition.subject(event.playerId)
            require(event.playerId != null || plan.scope == "server") { "Player graph requires a player occurrence" }
            serial = Math.addExact(serial, 1)
            // The cause current while the event is admitted belongs to every later step of this occurrence.
            occurrence = Occurrence(event.playerId, serial, result, journal, InvocationCause.current())
            queue.acquire(occurrence, event.playerId); occurrences.add(occurrence)
            occurrence.route(node, event.output, Frame(event.values, mapOf(node.id to event.values)), node.id)
            occurrence.releaseIfIdle()
        } catch (failure: Exception) { occurrence?.close(); result?.complete(false); report(node, "graph.admission-failed", failure) }
    }
    private inner class Occurrence(val player: UUID?, private val number: Long, private val result: CompletableFuture<Boolean>?, private val journal: InvocationJournal?, private val cause: Any?) : AutoCloseable {
        private val invocations = mutableSetOf<Invocation>()
        private var live = true
        private var failed = false
        private var count = 1 // The event is an invocation too.
        private var next = 0
        fun route(node: GraphNodePlan, output: String?, frame: Frame, path: String) {
            if (!live || output == null) return
            for ((edgeIndex, edge) in node.execution.withIndex()) {
                if (edge.output != output) continue
                val stepId = if (journal == null) "" else java.util.HexFormat.of().formatHex(
                    java.security.MessageDigest.getInstance("SHA-256").digest("$path:$edgeIndex".toByteArray(Charsets.UTF_8)))
                val invocation = Invocation(plan.nodes.getValue(edge.node), frame, ++next, stepId)
                invocations.add(invocation); invocation.enqueue()
            }
        }
        fun releaseIfIdle() { if (invocations.isEmpty()) finish(true) }
        private inner class Invocation(private val node: GraphNodePlan, private val frame: Frame, private val numberInOccurrence: Int, private val stepId: String) {
            private val evaluations = plan.evaluations(node)
            private val results = mutableMapOf<String, EntryValue>()
            private var index = 0
            private var running = true
            private var handle: AutoCloseable? = null
            private var pending: java.util.concurrent.atomic.AtomicReference<*>? = null
            private var admitted = journal == null
            private var emissions = 0
            fun enqueue() { queue.enqueue(this@Occurrence) { step() } }
            private fun failure(node: GraphNodePlan, error: Throwable? = null, outcome: ExecutionOutcome.Failed? = null) {
                failed = true; running = false; pending?.set(null); pending = null
                val owned = handle; handle = null
                try { owned?.close() } catch (cleanup: Throwable) {
                    if (error != null) { if (cleanup !== error) error.addSuppressed(cleanup) }
                    else report(node, "graph.cleanup-failed", cleanup)
                }
                invocations.remove(this)
                if (outcome != null) diagnose(RuntimeDiagnostic("graph.execution-failed",
                    node.definition.extension.artifact.id, node.definition.id, runtime.generation,
                    "Graph $id: ${outcome.code}: ${outcome.message}".take(2048), outcomeCode = outcome.code))
                else report(node, "graph.execution-failed", error)
                releaseIfIdle()
            }
            private fun inputs(consumer: GraphNodePlan): Map<String, EntryValue> {
                val values = frame.values.toMutableMap()
                val configuration = consumer.configuration()
                for (port in consumer.definition.literalInputs) {
                    val context = port["context"].asString
                    values.remove(context)
                    val field = port["literalField"].asString
                    val literal = configuration.has(field)
                    val connected = consumer.inputs.any { it.context == context }
                    check(literal != connected) { "Choose exactly one literal or connected input source" }
                    if (literal) values[context] = literalInputValue(configuration[field], port.getAsJsonObject("type"))
                }
                for (edge in consumer.inputs) {
                    val source = plan.nodes.getValue(edge.node)
                    values[edge.context] = if (source.evaluator) results.getValue(source.id)
                    else frame.outputs.getValue(source.id).getValue(source.outputContexts.getValue(edge.output))
                }
                check(values.size <= 64) { "Invocation context exceeded" }
                return values.toMap()
            }
            private fun step() {
                // Steps run on later ticks; each runs inside the cause that admitted its occurrence.
                val previous = InvocationCause.replace(cause)
                try { stepWithinCause() } finally { InvocationCause.replace(previous) }
            }
            private fun stepWithinCause() {
                if (!live || !running || closed || !runtime.active) { close(); return }
                try {
                    check(++count <= 4096) { "Graph invocation budget exceeded" }
                    if (!admitted) {
                        admitted = true
                        await(journal!!.begin(stepId, node.id)) { admission, error ->
                            try {
                                if (error != null) throw IllegalStateException("Step admission failed", error)
                                when (admission) {
                                    InvocationJournal.Admission.Execute -> enqueue()
                                    InvocationJournal.Admission.StopBranch -> { running = false; invocations.remove(this); releaseIfIdle() }
                                    is InvocationJournal.Admission.Replay -> {
                                        node.definition.completed(admission.outcome)
                                        node.definition.inputs(node.configuration(), admission.inputs)
                                        advance(admission.outcome, admission.inputs)
                                    }
                                    else -> failure(node, IllegalStateException("Step recovery was refused"))
                                }
                            } catch (failure: Exception) { failure(node, failure) }
                        }
                        return
                    }
                    if (index < evaluations.size) {
                        val evaluator = evaluations[index++]
                        val values = inputs(evaluator)
                        results[evaluator.id] = if (evaluator.definition.descriptor["family"].asString == "condition")
                            EntryValue.BooleanValue(runtime.condition(evaluator.definition.id, player, evaluator.configuration(), values))
                        else runtime.value(evaluator.definition.id, player, evaluator.configuration(), values)
                        enqueue(); return
                    }
                    val values = inputs(node)
                    // execute may enter a provider before returning its closeable handle.
                    // Step authority ends with the call; effect scope belongs to the program or its publication.
                    val owned = EffectInvocation.invoke({
                        check(live && running && !closed && runtime.active) { "Graph invocation is retired" }
                    }, {
                        check(effectScope.asBoolean && runtime.active) { "Graph effect scope is retired" }
                    }) { execute(node.definition.id, "$id:$number:$numberInOccurrence", player, node.configuration(), values, { outcome ->
                        if (!live || !running || closed || !runtime.active) return@execute
                        try {
                            when (outcome) {
                                is ExecutionOutcome.Completed -> {
                                    if (journal == null) advance(outcome, values)
                                    else await(journal.complete(stepId, outcome, values)) { committed, error ->
                                        try {
                                            if (error != null || committed != true) throw IllegalStateException("Step outcome was not committed", error)
                                            advance(outcome, values)
                                        } catch (failure: Exception) { failure(node, failure) }
                                    }
                                }
                                is ExecutionOutcome.Failed -> failure(node, outcome = outcome)
                            }
                        } catch (error: Exception) { failure(node, error) }
                    }, { emitted ->
                        check(live && running && !closed && runtime.active) { "Graph invocation is retired" }
                        check(++count <= 4096) { "Graph invocation budget exceeded" }
                        val carried = values + emitted.values
                        check(carried.size <= 64) { "Produced context exceeded" }
                        route(node, emitted.output, Frame(carried, frame.outputs + (node.id to emitted.values)), "$stepId:emit${++emissions}")
                    }) }
                    if (running && live) handle = owned else owned.close() // Completion can be synchronous.
                } catch (error: Exception) { failure(node, error) }
                catch (error: LinkageError) { failure(node, error) }
                catch (error: AssertionError) { failure(node, error) }
            }
            private fun advance(outcome: ExecutionOutcome.Completed, values: Map<String, EntryValue>) {
                val carried = values + outcome.values
                check(carried.size <= 64) { "Produced context exceeded" }
                route(node, outcome.output, Frame(carried, frame.outputs + (node.id to outcome.values)), stepId)
                running = false; invocations.remove(this); handle = null; releaseIfIdle()
            }
            private fun <T> await(stage: CompletionStage<T>, complete: (T?, Throwable?) -> Unit) {
                val callback = java.util.concurrent.atomic.AtomicReference<((T?, Throwable?) -> Unit)?>(null)
                callback.set { value, error -> scheduler.execute {
                    pending = null
                    if (live && running && !closed && runtime.active) complete(value, error)
                } }
                pending = callback
                stage.whenComplete { value, error -> callback.getAndSet(null)?.invoke(value, error) }
            }
            fun cancel() { running = false; pending?.set(null); pending = null; val owned = handle; handle = null; owned?.close() }
        }
        override fun close() = finish(false)
        private fun finish(success: Boolean) {
            if (!live) return
            live = false; queue.release(this); occurrences.remove(this)
            val retiring = invocations.toList(); invocations.clear()
            for (invocation in retiring) try { invocation.cancel() }
            catch (failure: Exception) { report(null, "graph.cleanup-failed", failure) }
            result?.complete(success && !failed)
        }
    }
    override fun retirePlayer(player: UUID) {
        scheduler.assertServerThread(); if (plan.scope == "server") return
        occurrences.filter { it.player == player }.toList().forEach { it.close() }
    }
    override fun close() {
        scheduler.assertServerThread()
        if (closed) return
        closed = true; active = false
        occurrences.toList().forEach { it.close() }
        subscriptions.asReversed().forEach { try { it.close() } catch (failure: Exception) { report(null, "graph.cleanup-failed", failure) } }
        subscriptions.clear(); retired()
    }
}
