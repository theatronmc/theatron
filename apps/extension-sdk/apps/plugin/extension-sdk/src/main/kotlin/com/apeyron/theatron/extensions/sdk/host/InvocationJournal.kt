package com.apeyron.theatron.extensions.sdk.host

import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue
import com.apeyron.theatron.extensions.sdk.runtime.snapshotEntryValues
import java.util.concurrent.CompletionStage

/**
 * A trusted module owns persistence for one immutable graph occurrence. The host never decides
 * whether an interrupted effect is safe to replay. A completed step is durable before successors
 * start; a replay restores that outcome without reevaluating inputs or executing the effect.
 */
interface InvocationJournal {
    fun begin(stepId: String, nodeId: String): CompletionStage<Admission>
    fun complete(stepId: String, outcome: ExecutionOutcome.Completed, inputs: Map<String, @JvmSuppressWildcards EntryValue>): CompletionStage<Boolean>

    sealed interface Admission {
        data object Execute : Admission
        class Replay(val outcome: ExecutionOutcome.Completed, inputs: Map<String, EntryValue>) : Admission {
            val inputs = snapshotEntryValues(inputs)
        }
        /** A domain policy declines this branch without evaluating inputs or affecting siblings. */
        data object StopBranch : Admission
        data object Refuse : Admission
    }
}
