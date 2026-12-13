package com.apeyron.theatron.extensions.host.lifecycle

import java.util.UUID

/** One budget for all graph programs in a generation, including each lazy evaluator step. */
internal class GraphWorkQueue(private val scheduler: HostScheduler, private val limits: HostLimits) : AutoCloseable {
    private data class Work(val owner: Any, val action: () -> Unit)
    private val queue = ArrayDeque<Work>()
    private val owners = mutableMapOf<Any, UUID?>()
    private var pump: AutoCloseable? = null
    private var closed = false
    fun acquire(owner: Any, player: UUID?) {
        scheduler.assertServerThread()
        check(!closed)
        require(owners.size < limits.maxGraphOccurrences && owners.values.count { it == player } < limits.maxPlayerGraphOccurrences) { "Graph occurrence budget exceeded" }
        check(owner !in owners)
        owners[owner] = player
    }
    fun enqueue(owner: Any, action: () -> Unit) {
        scheduler.assertServerThread()
        check(!closed && owner in owners)
        require(queue.size < limits.maxGraphQueuedSteps) { "Graph work queue exceeded" }
        queue.add(Work(owner, action))
        if (pump == null) pump = scheduler.later(1, Runnable { drain() })
    }
    private fun drain() {
        pump = null
        repeat(minOf(queue.size, limits.maxGraphStepsPerTick)) {
            val work = queue.removeFirstOrNull() ?: return@repeat
            if (!closed && work.owner in owners) work.action()
        }
        if (!closed && queue.isNotEmpty() && pump == null) pump = scheduler.later(1, Runnable { drain() })
    }
    fun release(owner: Any) {
        scheduler.assertServerThread()
        owners.remove(owner); queue.removeAll { it.owner === owner }
        if (queue.isEmpty()) { pump?.close(); pump = null }
    }
    override fun close() {
        scheduler.assertServerThread()
        closed = true; pump?.close(); pump = null; queue.clear(); owners.clear()
    }
}
