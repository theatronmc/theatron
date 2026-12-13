package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import java.util.Collections
import java.util.UUID

/** One deployment generation. JAR changes use restart; replacing gameplay retires this owner. */
class GenerationHost(
    override val generation: Long,
    extensions: List<LoadedExtension>,
    private val scheduler: HostScheduler,
    private val bindings: ModuleBindings,
    private val diagnostics: (RuntimeDiagnostic) -> Unit,
    private val limits: HostLimits = HostLimits(),
) : RuntimeGeneration {
    companion object {
        /** Checks the host's runtime requirements before an extension's initialize hook runs. */
        @JvmStatic fun checkRuntime(extension: LoadedExtension, bindings: ModuleBindings) {
            runtimeDefinitions(listOf(extension), bindings)
        }
    }

    private data class Delivery(val owner: ResourceOwner, val occurrence: EventOccurrence, val callback: (EventOccurrence) -> Unit, val definition: RuntimeDefinition, val enabled: () -> Boolean, val cause: Any?)
    private val definitions = LinkedHashMap(runtimeDefinitions(extensions, bindings))
    private val loaded = extensions.toMutableList()
    private val required = extensions.flatMap { it.artifact.contracts }.map { it.id }.toSet()
    private val graphPrograms = linkedMapOf<String, GraphProgram>()
    private val retired = mutableSetOf<String>()
    private val graphQueue = GraphWorkQueue(scheduler, limits)
    private val instances = ExecutionRegistry(generation, scheduler, bindings, ::report, limits)
    private data class Subscription(val entry: String, val program: String?, val enabled: () -> Boolean, val owner: ResourceOwner)
    private val subscriptions = linkedMapOf<String, Subscription>()
    private val queue = ArrayDeque<Delivery>()
    private var pump: AutoCloseable? = null
    private val revocation: AutoCloseable
    override var active = true
        private set
    override val pendingJobs get() = instances.pendingJobs
    override val instanceCount get() = instances.size
    override val subscriptionCount get() = subscriptions.size
    override val queuedEvents get() = queue.size
    override val ownedResources get() = instances.resources + subscriptions.values.sumOf { it.owner.size }

    init {
        scheduler.assertServerThread()
        require(generation > 0)
        ActivationPlan.resolve(extensions.map { it.artifact }, bindings.available())
        revocation = bindings.watchRevocations { id ->
            if (id in required) {
                report(RuntimeDiagnostic("generation.module-lost", "host", null, generation, "Required module contract lost: $id"))
                close()
            }
        }
    }
    private fun report(diagnostic: RuntimeDiagnostic) {
        // Diagnostics must not turn a cleanup failure into a second leaked resource.
        try { diagnostics(diagnostic) } catch (_: Exception) { } catch (_: LinkageError) { } catch (_: AssertionError) { }
    }
    private fun definition(id: String): RuntimeDefinition {
        scheduler.assertServerThread()
        check(active) { "Deployment generation is retired" }
        val definition = definitions[id] ?: error("Unknown runtime entry: $id")
        check(definition.extension.artifact.id !in retired) { "${definition.extension.artifact.id} is retired" }
        return definition
    }

    /**
     * Retires [extensionIds] while the rest of the generation keeps running: their subscriptions,
     * executions and queued events end, graph programs that use any of their entries close, and their
     * entries refuse further use.
     */
    fun retireExtensions(extensionIds: Set<String>) {
        scheduler.assertServerThread()
        if (!active || !retired.addAll(extensionIds)) return
        val entries = definitions.filterValues { it.extension.artifact.id in extensionIds }.keys
        graphPrograms.values.filter { program -> program.extensionIds.any { it in extensionIds } }.forEach { it.close() }
        subscriptions.filterValues { it.entry in entries }.keys.toList().forEach { instanceId ->
            val owner = subscriptions.remove(instanceId)?.owner ?: return@forEach
            owner.close()
            queue.removeAll { it.owner === owner }
        }
        cancelEmptyPump()
        instances.retireEntries(entries)
    }
    /** Throws, changing nothing, unless [replaceExtensions] with the same arguments would succeed. */
    fun checkReplacement(retire: Set<String>, add: List<LoadedExtension>) { replacement(retire, add) }

    private fun replacement(retire: Set<String>, add: List<LoadedExtension>): Map<String, RuntimeDefinition> {
        scheduler.assertServerThread()
        check(active) { "Deployment generation is retired" }
        val kept = loaded.filter { it.artifact.id !in retire && it.artifact.id !in retired }
        ActivationPlan.resolve(add.map { it.artifact }, bindings.available(), kept.map { it.artifact })
        val added = runtimeDefinitions(add, bindings)
        val remaining = definitions.filterValues { it.extension.artifact.id !in retire }.keys
        require(added.keys.none { it in remaining }) { "An added extension redefines a running entry" }
        return added
    }

    /**
     * Retires [retire] as [retireExtensions] does, forgets their entries, and adds [add] to this running
     * generation. Every other extension, and every program that does not use a retired one, keeps running.
     * Nothing changes when [add] cannot join.
     */
    fun replaceExtensions(retire: Set<String>, add: List<LoadedExtension>) {
        val added = replacement(retire, add)
        retireExtensions(retire)
        definitions.keys.removeAll(definitions.filterValues { it.extension.artifact.id in retire }.keys)
        loaded.removeAll { it.artifact.id in retire }
        loaded.addAll(add)
        definitions.putAll(added)
        retired.removeAll(add.map { it.artifact.id }.toSet())
    }

    override fun prepareGraph(programId: String, compiled: JsonObject): RuntimeGraphProgram {
        scheduler.assertServerThread(); check(active)
        require(programId.matches(Regex("[a-zA-Z0-9:._-]{1,64}")) && programId !in graphPrograms && graphPrograms.size < limits.maxGraphPrograms) { "Graph program identity/budget exceeded" }
        val plan = GraphPlan(compiled, definitions)
        val program = GraphProgram(programId, plan, this, scheduler, graphQueue,
            { entry, instance, actor, config, values, completion, emission ->
                instances.start(definition(entry), instance, actor, config, values, completion, retireWithPlayer = plan.scope != "server", emission = emission)
            }, { entry, instance, config, enabled, callback -> subscribeScoped(entry, instance, config, programId, enabled, callback) },
            { requireActiveSubscriptions(programId) }, ::report) { graphPrograms.remove(programId) }
        graphPrograms[programId] = program
        return program
    }
    override fun subscribe(id: String, instanceId: String, configuration: JsonObject, callback: (EventOccurrence) -> Unit): AutoCloseable =
        subscribeScoped(id, instanceId, configuration, null, { true }, callback)

    private fun requireActiveSubscriptions(program: String) {
        val active = subscriptions.values.filter { it.enabled() || it.program == program }
        require(active.size <= limits.maxSubscriptions && active.groupingBy { it.entry }.eachCount().all { (entry, count) ->
            count <= definition(entry).maxInstances
        }) { "Active subscription budget exceeded" }
    }

    private fun subscribeScoped(id: String, instanceId: String, configuration: JsonObject, program: String?, enabled: () -> Boolean, callback: (EventOccurrence) -> Unit): AutoCloseable {
        val definition = definition(id)
        val executor = definition.executor as? RegisteredEntry.Event ?: error("Entry is not an event")
        val config = definition.configuration(configuration)
        require(instanceId.matches(Regex("[a-zA-Z0-9:._-]{1,128}")))
        // Old subscriptions can stay live while a replacement is staged. Both pools are bounded,
        // and activation checks the combined budget before any staged callback can deliver.
        val accepting = enabled()
        val pool = subscriptions.values.filter { it.enabled() == accepting }
        require(instanceId !in subscriptions && pool.size < limits.maxSubscriptions && pool.count { it.entry == id } < definition.maxInstances) {
            "Subscription identity/budget exceeded"
        }
        val owner = ResourceOwner(scheduler, { report(RuntimeDiagnostic("subscription.cleanup-failed", definition.extension.artifact.id, id, generation, "Subscription cleanup failed", it)) }, limits.maxResourcesPerInstance)
        val services = bindings.scoped(definition.extension.artifact.contracts, owner)
        subscriptions[instanceId] = Subscription(id, program, enabled, owner)
        try {
            owner.own(executor.executor.subscribe(object : SubscriptionContext {
                override val generation = this@GenerationHost.generation
                override val contracts = services
                override fun configuration() = config.deepCopy()
            }) { occurrence ->
                scheduler.assertServerThread()
                if (!active || !owner.active || !enabled()) return@subscribe
                try { definition.executionOutput(occurrence.output); definition.context(occurrence.values, "produces") }
                catch (failure: Exception) { report(RuntimeDiagnostic("event.output-invalid", definition.extension.artifact.id, id, generation, "Event output does not match its contract", failure)); return@subscribe }
                if (queue.size >= limits.maxQueuedEvents) {
                    report(RuntimeDiagnostic("event.queue-limit", definition.extension.artifact.id, id, generation, "Event queue is full"))
                } else {
                    // Delivery waits for the pump; the cause of the observation travels with it.
                    queue.add(Delivery(owner, occurrence, callback, definition, enabled, InvocationCause.current()))
                    schedulePump()
                }
            })
        } catch (failure: Throwable) {
            subscriptions.remove(instanceId); owner.close(); throw failure
        }
        return AutoCloseable {
            scheduler.assertServerThread()
            if (subscriptions[instanceId]?.owner === owner) subscriptions.remove(instanceId)
            owner.close(); queue.removeAll { it.owner === owner }
            cancelEmptyPump()
        }
    }
    private fun schedulePump() {
        if (pump != null || queue.isEmpty() || !active) return
        pump = scheduler.later(1, Runnable {
            pump = null
            // Snapshot the batch size. Reentrant event production cannot consume this tick forever.
            repeat(minOf(queue.size, limits.maxEventsPerTick)) {
                val delivery = queue.removeFirstOrNull() ?: return@repeat
                if (active && delivery.owner.active && delivery.enabled()) {
                    val previous = InvocationCause.replace(delivery.cause)
                    try { delivery.callback(delivery.occurrence) }
                    catch (failure: Exception) { report(RuntimeDiagnostic("event.dispatch-failed", delivery.definition.extension.artifact.id, delivery.definition.id, generation, "Event callback failed", failure)) }
                    finally { InvocationCause.replace(previous) }
                }
            }
            schedulePump()
        })
    }
    private fun cancelEmptyPump() {
        if (queue.isEmpty()) { pump?.close(); pump = null }
    }
    override fun execute(id: String, instanceId: String, player: UUID?, configuration: JsonObject,
                values: Map<String, EntryValue>, completion: (ExecutionOutcome) -> Unit): AutoCloseable =
        instances.start(definition(id), instanceId, player, configuration, values, completion)

    private fun evaluation(definition: RuntimeDefinition, player: UUID?, config: JsonObject, values: Map<String, EntryValue>, owner: ResourceOwner): EvaluationContext {
        definition.subject(player)
        val detached = definition.configuration(config)
        definition.inputs(detached, values)
        return object : EvaluationContext {
            override val reads = bindings.readOnly(definition.extension.artifact.contracts, owner)
            override val playerId = player
            override val generation = this@GenerationHost.generation
            override val values = Collections.unmodifiableMap(values.toMap())
            override fun configuration() = detached.deepCopy()
        }
    }
    override fun condition(id: String, player: UUID?, configuration: JsonObject, values: Map<String, EntryValue>): Boolean {
        val definition = definition(id)
        val executor = definition.executor as? RegisteredEntry.Condition ?: error("Entry is not a condition")
        return evaluate(definition) { owner -> executor.executor.evaluate(evaluation(definition, player, configuration, values, owner)) }
    }
    override fun value(id: String, player: UUID?, configuration: JsonObject, values: Map<String, EntryValue>): EntryValue {
        val definition = definition(id)
        val executor = definition.executor as? RegisteredEntry.Value ?: error("Entry is not a value")
        return evaluate(definition) { owner -> executor.executor.evaluate(evaluation(definition, player, configuration, values, owner)).also(definition::output) }
    }
    private fun <T> evaluate(definition: RuntimeDefinition, operation: (ResourceOwner) -> T): T {
        val owner = ResourceOwner(scheduler, { failure -> report(RuntimeDiagnostic("evaluation.cleanup-failed",
            definition.extension.artifact.id, definition.id, generation, "Evaluation cleanup failed", failure)) }, limits.maxResourcesPerInstance)
        try { return operation(owner).also { check(active) { "Deployment generation retired during evaluation" } } }
        catch (failure: Exception) {
            report(RuntimeDiagnostic("evaluation.failed", definition.extension.artifact.id, definition.id, generation, "Entry evaluation failed", failure))
            throw IllegalStateException("${definition.extension.artifact.id}/${definition.id}: evaluation failed", failure)
        } finally { owner.close() }
    }
    override fun retirePlayer(player: UUID) {
        scheduler.assertServerThread()
        queue.removeAll { it.occurrence.playerId == player }
        cancelEmptyPump()
        graphPrograms.values.toList().forEach { it.retirePlayer(player) }
        instances.retirePlayer(player)
    }
    override fun close() {
        scheduler.assertServerThread()
        if (!active) return
        active = false
        graphPrograms.values.toList().forEach { it.close() }; graphPrograms.clear(); graphQueue.close()
        revocation.close()
        pump?.close(); pump = null; queue.clear()
        subscriptions.values.toList().forEach { it.owner.close() }; subscriptions.clear()
        instances.close()
    }
}
