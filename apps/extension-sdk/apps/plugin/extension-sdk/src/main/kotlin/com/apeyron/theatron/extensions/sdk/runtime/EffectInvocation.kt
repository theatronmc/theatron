package com.apeyron.theatron.extensions.sdk.runtime

/**
 * Synchronous host-to-module call authority. Providers recheck immediately before commitment
 * after calling potentially reentrant server APIs. Not a JVM sandbox. Direct trusted module calls
 * have no extension scope to revoke.
 */
object EffectInvocation {
    private val authority = ThreadLocal<(() -> Unit)?>()
    private val scope = ThreadLocal<(() -> Unit)?>()

    @JvmStatic fun requireActive() { authority.get()?.invoke() }

    /**
     * The current call's authority, for an operation whose work continues on later server ticks. The
     * probe answers, on the server thread, whether the execution that submitted it and its binding are
     * still live; a provider asks it immediately before every later commitment and stops when it says
     * no. It grants nothing: the host alone decides liveness. Outside any host call it is always live.
     * It says no once the submitting execution has completed, so it suits work its operation waits for.
     */
    @JvmStatic fun capture(): java.util.function.BooleanSupplier = probe(authority.get())

    /**
     * The current call's Extension scope, for an effect that deliberately outlives the operation that
     * started it (damage over time, a projectile in flight, a held charge). The probe answers whether the
     * Extension generation and graph owner (the publication for disposable calls), and the module binding it called, are
     * still live; unlike [capture] it stays live after the submitting execution finishes. A later graph
     * failure does not roll back an already committed effect; explicit owner cancellation still retires it. Player
     * lifecycle is the provider's own. Where the host declared no scope it is [capture].
     */
    @JvmStatic fun captureScope(): java.util.function.BooleanSupplier = scope.get()?.let(::probe) ?: capture()

    private fun probe(captured: (() -> Unit)?): java.util.function.BooleanSupplier {
        if (captured == null) return java.util.function.BooleanSupplier { true }
        return java.util.function.BooleanSupplier {
            try { captured(); true } catch (retired: RuntimeException) { false }
        }
    }

    /** Host adapter entry point. Nested calls retain the enclosing authority; all exits restore it. */
    fun <T> invoke(checkActive: () -> Unit, operation: () -> T): T = invoke(checkActive, null, operation)

    /** As above, also declaring the scope [captureScope] reports; nested scopes compose like authority. */
    fun <T> invoke(checkActive: () -> Unit, checkScope: (() -> Unit)?, operation: () -> T): T {
        val previous = authority.get()
        val previousScope = scope.get()
        authority.set { previous?.invoke(); checkActive() }
        if (checkScope != null) scope.set { previousScope?.invoke(); checkScope() }
        try {
            requireActive()
            return operation()
        } finally {
            if (previous == null) authority.remove() else authority.set(previous)
            if (previousScope == null) scope.remove() else scope.set(previousScope)
        }
    }
}
