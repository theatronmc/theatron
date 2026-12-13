package com.apeyron.theatron.extensions.sdk.runtime

/**
 * Module-owned causation carried by the host. A module makes a cause current around the synchronous
 * call that admits graph work (a program invocation, a subscription delivery); the host restores that
 * cause around every later step, queued delivery and coroutine resumption of the work it admitted.
 * The host never inspects the value. Server-thread call context for trusted code, not a sandbox.
 */
object InvocationCause {
    private val cause = ThreadLocal<Any?>()

    /** The cause of the work running on this thread, or null outside any. */
    @JvmStatic fun current(): Any? = cause.get()

    /** Runs [operation] with [value] current; every exit restores the enclosing cause. */
    @JvmStatic fun <T> within(value: Any?, operation: java.util.function.Supplier<T>): T {
        val previous = replace(value)
        try { return operation.get() } finally { replace(previous) }
    }

    /** Host adapter entry point for coroutine resumption: installs [value] and returns the cause it replaced. */
    @JvmStatic fun replace(value: Any?): Any? {
        val previous = cause.get()
        if (value == null) cause.remove() else cause.set(value)
        return previous
    }
}
