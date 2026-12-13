package com.apeyron.theatron.extensions.sdk.host

import java.util.UUID
import java.util.concurrent.CompletionStage
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence

/** Platform module seam. A prepared graph does not subscribe or execute until staged and activated. */
interface RuntimeGraphProgram : AutoCloseable {
    val active: Boolean
    val closed: Boolean
    val occurrenceCount: Int
    fun stage()
    /** Stage a module-owned saved branch without subscribing to live events. */
    fun stageForInvocation()
    /** Stage a disposable call whose long-lived effects belong to the supplied publication scope. */
    fun stageForInvocation(effectScope: java.util.function.BooleanSupplier)
    /**
     * Invoke a declared event root in a program staged for invocation. Completion covers all
     * branches and suspended actions; false means admission, execution or retirement failed.
     * This is execution acknowledgement, not a durable receipt or permission to retry effects.
     */
    fun invoke(eventNodeId: String, occurrence: EventOccurrence, journal: InvocationJournal? = null): CompletionStage<Boolean>
    fun activate()
    fun pause()
    fun retirePlayer(player: UUID)
}
