package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import java.util.concurrent.CompletionStage;

/** Calls a module-owned graph from the active, qualified publication on the server thread. */
@FunctionalInterface
public interface FlowInvocationContract {
    Capability<FlowInvocationContract> CAPABILITY = new Capability<>("theatron:flow-invocation", FlowInvocationContract.class);

    enum Result { COMPLETED, REFUSED, FAILED }

    /**
     * REFUSED guarantees no execution began. FAILED may have applied external effects.
     * Completion is not a durable receipt and must not be used to retry external effects.
     */
    default CompletionStage<Result> invoke(String graphKey, String eventNodeId, EventOccurrence occurrence) {
        return invoke(graphKey, eventNodeId, occurrence, null);
    }

    /** The owning module may supply its durable record for this immutable occurrence.
     * Cancelling the returned toCompletableFuture() retires this invocation on the server thread.
     * Cancellation cannot undo a module effect that was already submitted.
     */
    CompletionStage<Result> invoke(String graphKey, String eventNodeId, EventOccurrence occurrence, InvocationJournal journal);

    /**
     * The entry id of an event node in a callable graph of the active publication, or null when that graph or node
     * is not callable. An invocation must carry exactly the context its root declares, so a module that can offer
     * optional context reads the root first. Server thread only; reads the published graph, never runs it.
     */
    default String eventEntry(String graphKey, String eventNodeId) { return null; }
}
