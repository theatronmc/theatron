package com.apeyron.theatron.extensions.host.lifecycle

import kotlinx.coroutines.CoroutineDispatcher
import kotlin.coroutines.CoroutineContext

/** Kernel adapter; all runtime callbacks and cleanup run on the server thread. */
interface HostScheduler {
    fun isServerThread(): Boolean
    /** Must accept coroutine continuations until owned jobs finish cancellation. */
    fun execute(task: Runnable)
    fun later(ticks: Long, task: Runnable): AutoCloseable
    fun assertServerThread() { check(isServerThread()) { "Extension host requires the server thread" } }
}

internal class ServerDispatcher(private val scheduler: HostScheduler) : CoroutineDispatcher() {
    override fun isDispatchNeeded(context: CoroutineContext) = !scheduler.isServerThread()
    override fun dispatch(context: CoroutineContext, block: Runnable) = scheduler.execute(block)
}

data class RuntimeDiagnostic(
    val code: String,
    val extensionId: String,
    val entryId: String?,
    val generation: Long,
    val message: String,
    val cause: Throwable? = null,
    val outcomeCode: String? = null,
)
