package com.apeyron.theatron.plugin.extensions.install

import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.FutureTask
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** At most one running task and one replacement; a retired connection cannot build a backlog. */
internal class InstallationTaskLane(name: String) : AutoCloseable {
    private val executor = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(1),
        { task -> Thread(task, name).apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
    private var owner: Any? = null
    private var pending: FutureTask<Unit>? = null
    private var followUp: (() -> Unit)? = null
    private var closed = false

    @Synchronized fun submit(identity: Any, coalesce: Boolean = false, action: () -> Unit) {
        if (closed) return
        if (owner === identity) {
            if (coalesce) followUp = action
            return
        }
        cancel()
        owner = identity
        lateinit var task: FutureTask<Unit>
        task = FutureTask {
            try { action() } finally { synchronized(this) {
                if (pending === task) {
                    val next = followUp
                    owner = null; pending = null; followUp = null
                    if (next != null) submit(identity, coalesce, next)
                }
            } }
        }
        pending = task
        executor.execute(task)
    }
    @Synchronized fun cancel() {
        pending?.let { it.cancel(true); executor.remove(it) }
        owner = null; pending = null; followUp = null
    }
    @Synchronized override fun close() {
        closed = true; cancel(); executor.shutdownNow()
    }
}
