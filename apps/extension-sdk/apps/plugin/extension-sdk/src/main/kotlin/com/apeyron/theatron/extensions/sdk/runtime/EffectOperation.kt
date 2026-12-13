package com.apeyron.theatron.extensions.sdk.runtime

import java.util.UUID
import java.util.concurrent.CompletionStage

/** Audited module surface for one submission per action, not arbitrary effect replay or a JVM sandbox. */
interface AtMostOnceModuleContract

/** Immutable module command. Null attribution is an actual server operation, never a synthetic player. */
interface EffectRequest { fun playerId(): UUID? }

/** Module-issued identity and completion. Cancelling a caller never implies rollback of this operation. */
class EffectOperation<T>(val id: UUID, completion: CompletionStage<T>) {
    // Callers cannot complete/cancel the module's source by obtaining a CompletableFuture.
    val completion: CompletionStage<T> = completion.thenApply { it }.toCompletableFuture().minimalCompletionStage()
}
