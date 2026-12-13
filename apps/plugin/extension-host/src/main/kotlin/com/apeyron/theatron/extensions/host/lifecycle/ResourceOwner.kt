package com.apeyron.theatron.extensions.host.lifecycle

import java.util.IdentityHashMap

/** Reverse-order, idempotent cleanup; one failing resource does not abandon the rest. */
internal class ResourceOwner(
    private val scheduler: HostScheduler,
    private val cleanupFailure: (Throwable) -> Unit,
    private val maximum: Int = 128,
) : AutoCloseable {
    private val resources = mutableListOf<AutoCloseable>()
    private val identities = IdentityHashMap<AutoCloseable, Boolean>()
    var active = true
        private set
    var cleanupFailed = false
        private set
    val size get() = resources.size

    fun own(resource: AutoCloseable) {
        scheduler.assertServerThread()
        if (identities.containsKey(resource)) return
        if (!active) {
            // Keep a bounded identity ledger so an already closed borrowed registration is
            // not closed twice when an in-flight provider call returns during retirement.
            if (identities.size < maximum * 2) identities[resource] = true
            clean(resource); return
        }
        if (resources.size >= maximum) {
            clean(resource)
            throw IllegalStateException("Execution resource budget exceeded")
        }
        identities[resource] = true
        resources.add(resource)
    }
    fun release(resource: AutoCloseable) {
        scheduler.assertServerThread()
        if (identities.remove(resource) == null) return
        resources.removeAll { it === resource }
        clean(resource)
    }
    override fun close() {
        scheduler.assertServerThread()
        if (!active) return
        active = false
        val closing = resources.toList().asReversed()
        resources.clear()
        closing.forEach(::clean)
    }
    private fun clean(resource: AutoCloseable) {
        try { resource.close() }
        catch (failure: Exception) { cleanupFailed = true; cleanupFailure(failure) }
        catch (failure: LinkageError) { cleanupFailed = true; cleanupFailure(failure) }
        catch (failure: AssertionError) { cleanupFailed = true; cleanupFailure(failure) }
    }
}
