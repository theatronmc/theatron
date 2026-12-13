package com.apeyron.theatron.extensions.sdk.runtime

/** Thin-JAR descriptor protocol and current binary SDK contract; previous ABIs are refused. */
const val EXTENSION_RUNTIME_ABI = 7

/**
 * Construction/registration declare executors only. Acquire resources through execution scopes,
 * or in [initialize] when they belong to the extension as a whole.
 */
@JvmDefaultWithoutCompatibility
interface RuntimeExtension {
    fun register(entries: EntryRegistrar)

    /**
     * Runs once on the server thread when the host activates the extension, after every declared
     * provider plugin is enabled. It must return within the host's lifecycle budget (5 seconds); throwing
     * or overrunning blocks the extension. The host cannot interrupt a hook, so an overrun is detected
     * after the hook returns. Whatever it acquires (listeners, tasks, provider hooks) is the extension's
     * to release in [shutdown].
     */
    fun initialize(context: LifecycleContext) {}

    /**
     * Runs on the server thread when the host deactivates the extension, including when a declared
     * provider plugin is disabled, and after a failed [initialize]. It must release what [initialize]
     * acquired and tolerate a partial initialization.
     */
    fun shutdown(context: LifecycleContext) {}
}

/** What the host hands an extension's lifecycle hooks. */
interface LifecycleContext {
    /** Logs under the host plugin's logger, prefixed with the extension ID. */
    val logger: java.util.logging.Logger
}

interface EntryRegistrar {
    fun event(id: String, executor: EventExecutor)
    fun condition(id: String, executor: ConditionExecutor)
    fun value(id: String, executor: ValueExecutor)
    fun action(id: String, executor: ActionExecutor)
    fun behavior(id: String, executor: BehaviorExecutor)
}

fun interface EventExecutor {
    fun subscribe(context: SubscriptionContext, emit: (EventOccurrence) -> Unit): AutoCloseable
}
fun interface ConditionExecutor { fun evaluate(context: EvaluationContext): Boolean }
fun interface ValueExecutor { fun evaluate(context: EvaluationContext): EntryValue }
fun interface ActionExecutor { suspend fun execute(context: ExecutionContext): ExecutionOutcome }
fun interface BehaviorExecutor { suspend fun run(context: ExecutionContext): ExecutionOutcome }
