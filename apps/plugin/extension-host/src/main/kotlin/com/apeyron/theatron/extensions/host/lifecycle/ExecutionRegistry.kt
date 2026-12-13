package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import kotlinx.coroutines.*
import java.util.UUID
import kotlin.coroutines.CoroutineContext

/** Restores the admitting cause on every resumption, not only the first synchronous segment. */
private class CauseElement(private val cause: Any?) : ThreadContextElement<Any?> {
    companion object Key : CoroutineContext.Key<CauseElement>
    override val key: CoroutineContext.Key<CauseElement> get() = Key
    override fun updateThreadContext(context: CoroutineContext): Any? = InvocationCause.replace(cause)
    override fun restoreThreadContext(context: CoroutineContext, oldState: Any?) { InvocationCause.replace(oldState) }
}

internal class ExecutionRegistry(
    private val generation: Long,
    private val scheduler: HostScheduler,
    private val bindings: ModuleBindings,
    private val diagnose: (RuntimeDiagnostic) -> Unit,
    private val limits: HostLimits,
) : AutoCloseable {
    private data class Key(val entry: String, val instance: String, val player: UUID?)
    private class Instance(val owner: ResourceOwner, val retireWithPlayer: Boolean) {
        lateinit var job: Job
        var live = true
    }
    private val instances = linkedMapOf<Key, Instance>()
    private val retiredJobs = linkedMapOf<Job, UUID?>()
    private val root = SupervisorJob()
    private val scope = CoroutineScope(root + ServerDispatcher(scheduler))
    private var active = true
    val pendingJobs get() = root.children.count()
    val size get() = instances.size
    val resources get() = instances.values.sumOf { it.owner.size }

    fun start(definition: RuntimeDefinition, instanceId: String, player: UUID?, configuration: JsonObject,
              values: Map<String, EntryValue>, completion: (ExecutionOutcome) -> Unit, retireWithPlayer: Boolean = true,
              emission: ((ExecutionOutcome.Completed) -> Unit)? = null): AutoCloseable {
        scheduler.assertServerThread()
        check(active) { "Deployment generation is retired" }
        require(instanceId.matches(Regex("[a-zA-Z0-9:._-]{1,128}"))) { "Invalid instance ID" }
        definition.subject(player)
        val config = definition.configuration(configuration)
        definition.inputs(config, values)
        val key = Key(definition.id, instanceId, player)
        require(key !in instances) { "Instance is already running" }
        require(instances.size + retiredJobs.size < limits.maxInstances && instances.keys.count { it.player == player } + retiredJobs.values.count { it == player } < limits.maxPlayerInstances &&
            instances.keys.count { it.entry == definition.id } < definition.maxInstances) { "Execution instance budget exceeded" }
        require(definition.executor is RegisteredEntry.Action || definition.executor is RegisteredEntry.Behavior) { "Entry is not executable" }
        fun report(code: String, failure: Throwable? = null) = diagnose(RuntimeDiagnostic(code, definition.extension.artifact.id,
            definition.id, generation, failure?.message?.take(2048) ?: code, failure))
        val owner = ResourceOwner(scheduler, { report("resource.cleanup-failed", it) }, limits.maxResourcesPerInstance)
        val instance = Instance(owner, retireWithPlayer)
        val lifecycle = definition.descriptor.getAsJsonObject("lifecycle")
        val effect = if (lifecycle["effect"].asString == "at-most-once") EffectAdmission(
            definition.extension.artifact.contracts.single { it.id == lifecycle["contract"].asString }, player) { operationId ->
                diagnose(RuntimeDiagnostic("effect.submitted", definition.extension.artifact.id, definition.id,
                    generation, "Module operation $operationId was submitted; completion may outlive this execution"))
            } else null
        var emissions = 0
        val context = ManagedExecution(player, generation, config, values,
            // The execution's owner ends with it; an effect that outlives it answers to the generation.
            bindings.scoped(definition.extension.artifact.contracts, owner, effect = effect, generation = { active }),
            bindings.readOnly(definition.extension.artifact.contracts, owner), owner, scheduler) { output ->
                check(active && instance.live) { "Execution is retired" }
                check(definition.executor is RegisteredEntry.Behavior && lifecycle["effect"].asString == "none") {
                    "Only effect-free managed behaviors may emit branches"
                }
                check(emission != null) { "Branch emission requires a graph invocation" }
                require(++emissions <= 64) { "Execution emission budget exceeded" }
                definition.completed(output)
                emission(output)
            }
        fun finish(outcome: ExecutionOutcome?) {
            if (!instance.live) return
            instance.live = false
            instances.remove(key)
            owner.close()
            if (active && outcome != null) {
                try { completion(if (owner.cleanupFailed && outcome is ExecutionOutcome.Completed) ExecutionOutcome.Failed("resource.cleanup-failed", "Owned resource cleanup failed") else outcome) }
                catch (failure: Exception) { report("execution.completion-failed", failure) }
            }
        }
        instances[key] = instance
        instance.job = scope.launch(CauseElement(InvocationCause.current()), start = CoroutineStart.LAZY) {
            try {
                val result = when (val executor = definition.executor) {
                    is RegisteredEntry.Action -> executor.executor.execute(context)
                    is RegisteredEntry.Behavior -> executor.executor.run(context)
                }
                if (result is ExecutionOutcome.Completed) {
                    try { definition.completed(result) }
                    catch (failure: IllegalArgumentException) {
                        report("execution.output-invalid", failure)
                        finish(ExecutionOutcome.Failed("execution.output-invalid", "Entry output does not match its admitted contract"))
                        return@launch
                    }
                }
                if (result is ExecutionOutcome.Failed) diagnose(RuntimeDiagnostic("execution.action-failed",
                    definition.extension.artifact.id, definition.id, generation,
                    "${result.code}: ${result.message}".take(2048), outcomeCode = result.code))
                finish(result)
            } catch (failure: CancellationException) { finish(null) }
            catch (failure: Exception) { report("execution.failed", failure); finish(ExecutionOutcome.Failed("execution.failed", failure.message?.take(2048) ?: "Execution failed")) }
            catch (failure: LinkageError) { report("execution.linkage-failed", failure); finish(ExecutionOutcome.Failed("execution.linkage-failed", "Extension linkage failed")) }
            catch (failure: AssertionError) { report("execution.failed", failure); finish(ExecutionOutcome.Failed("execution.failed", "Extension assertion failed")) }
            finally { finish(null) }
        }
        instance.job.invokeOnCompletion {
            if (scheduler.isServerThread()) retiredJobs.remove(instance.job)
            else scheduler.execute(Runnable { retiredJobs.remove(instance.job) })
        }
        try {
            if (definition.executor is RegisteredEntry.Action) {
                owner.own(scheduler.later(limits.actionDeadlineTicks, Runnable {
                    if (instance.live) {
                        report("execution.timeout")
                        retiredJobs[instance.job] = player
                        finish(ExecutionOutcome.Failed("execution.timeout", "Action deadline exceeded"))
                        instance.job.cancel()
                    }
                }))
            }
            instance.job.start()
        } catch (failure: Throwable) {
            finish(null); instance.job.cancel(); throw failure
        }
        return AutoCloseable {
            scheduler.assertServerThread()
            if (instance.live) { retiredJobs[instance.job] = player; finish(null); instance.job.cancel() }
        }
    }
    fun retirePlayer(player: UUID) {
        scheduler.assertServerThread()
        instances.filter { (key, instance) -> key.player == player && instance.retireWithPlayer }.toList().forEach { (key, instance) -> retire(key, instance) }
    }
    fun retireEntries(entries: Set<String>) {
        scheduler.assertServerThread()
        instances.filterKeys { it.entry in entries }.toList().forEach { (key, instance) -> retire(key, instance) }
    }
    private fun retire(key: Key, instance: Instance) {
        instances.remove(key); instance.live = false; retiredJobs[instance.job] = key.player; instance.owner.close(); instance.job.cancel()
    }
    override fun close() {
        scheduler.assertServerThread()
        if (!active) return
        active = false
        val retiring = instances.values.toList()
        instances.clear()
        retiring.forEach { it.live = false; it.owner.close(); it.job.cancel() }
        root.cancel()
    }
}

data class HostLimits(
    val maxInstances: Int = 256,
    val maxPlayerInstances: Int = 32,
    val maxResourcesPerInstance: Int = 128,
    val maxSubscriptions: Int = 512,
    val maxQueuedEvents: Int = 256,
    val maxEventsPerTick: Int = 64,
    val actionDeadlineTicks: Long = 200,
    val maxGraphPrograms: Int = 64,
    val maxGraphOccurrences: Int = 64,
    val maxPlayerGraphOccurrences: Int = 16,
    val maxGraphQueuedSteps: Int = 4096,
    val maxGraphStepsPerTick: Int = 64,
) {
    init {
        require(maxInstances in 1..4096 && maxPlayerInstances in 1..maxInstances)
        require(maxResourcesPerInstance in 1..1024 && maxSubscriptions in 1..4096)
        require(maxQueuedEvents in 1..4096 && maxEventsPerTick in 1..maxQueuedEvents)
        require(actionDeadlineTicks in 1..1200)
        require(maxGraphPrograms in 1..128 && maxGraphOccurrences in 1..4096)
        require(maxPlayerGraphOccurrences in 1..maxGraphOccurrences)
        require(maxGraphQueuedSteps in 1..4096 && maxGraphStepsPerTick in 1..maxGraphQueuedSteps)
    }
}
