package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import kotlinx.coroutines.*
import java.util.Collections
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import java.util.concurrent.CompletionStage
import java.util.concurrent.atomic.AtomicReference

internal class ManagedExecution(
    override val playerId: UUID?,
    override val generation: Long,
    configuration: JsonObject,
    values: Map<String, EntryValue>,
    override val contracts: ModuleContracts,
    override val reads: ReadOnlyModuleContracts,
    private val owner: ResourceOwner,
    private val scheduler: HostScheduler,
    private val emitOutput: (ExecutionOutcome.Completed) -> Unit,
) : ExecutionContext {
    private val config = configuration.deepCopy()
    override val values: Map<String, EntryValue> = Collections.unmodifiableMap(values.toMap())
    override fun configuration() = config.deepCopy()
    override fun own(resource: AutoCloseable) = owner.own(resource)
    override fun emit(output: String, values: Map<String, EntryValue>) {
        scheduler.assertServerThread()
        check(owner.active) { "Execution is retired" }
        emitOutput(ExecutionOutcome.Completed(output, values))
    }
    override suspend fun pauseTicks(ticks: Long) {
        scheduler.assertServerThread()
        require(ticks in 1..1200) { "Tick delay must be between 1 and 1200" }
        check(owner.active) { "Execution is retired" }
        suspendCancellableCoroutine { continuation ->
            lateinit var registration: AutoCloseable
            registration = scheduler.later(ticks, Runnable {
                owner.release(registration)
                if (owner.active && continuation.isActive) continuation.resume(Unit)
                else continuation.cancel()
            })
            owner.own(registration)
            continuation.invokeOnCancellation {
                if (scheduler.isServerThread()) owner.release(registration)
                else scheduler.execute(Runnable { owner.release(registration) })
            }
        }
    }
    override suspend fun <T> awaitCompletion(completion: CompletionStage<T>): T {
        scheduler.assertServerThread()
        check(owner.active) { "Execution is retired" }
        return suspendCancellableCoroutine { continuation ->
            // The source callback captures only this holder; cancellation detaches the whole execution.
            val pending = AtomicReference<((T, Throwable?) -> Unit)?>(null)
            val registration = AutoCloseable { if (pending.getAndSet(null) != null) continuation.cancel() }
            pending.set { value, failure ->
                scheduler.execute(Runnable {
                    owner.release(registration)
                    if (!owner.active || !continuation.isActive) continuation.cancel()
                    else if (failure != null) continuation.resumeWithException(failure)
                    else continuation.resume(value)
                })
            }
            owner.own(registration)
            continuation.invokeOnCancellation {
                pending.set(null)
                if (scheduler.isServerThread()) owner.release(registration)
                else scheduler.execute(Runnable { owner.release(registration) })
            }
            try {
                completion.whenComplete { value, failure -> pending.getAndSet(null)?.invoke(value, failure) }
            } catch (failure: Throwable) {
                val wasPending = pending.getAndSet(null) != null
                owner.release(registration)
                if (wasPending && continuation.isActive) continuation.resumeWithException(failure)
            }
        }
    }

}
