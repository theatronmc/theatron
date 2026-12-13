package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import com.google.gson.JsonObject;
import java.util.concurrent.CompletionStage;

/** Trusted modules may resume a program captured from their verified publication, after requalification. */
@FunctionalInterface
public interface RetainedFlowInvocationContract {
    Capability<RetainedFlowInvocationContract> CAPABILITY = new Capability<>("theatron:retained-flow-invocation", RetainedFlowInvocationContract.class);
    CompletionStage<FlowInvocationContract.Result> invoke(Program program, String root, EventOccurrence event, InvocationJournal journal);

    /** The calling module may retain identities only for resources whose historical authority it owns.
     * These are not extension-supplied overrides; this capability is never exposed to extension code.
     */
    record Program(String key, JsonObject publicationLock, JsonObject publishedGraph,
                   java.util.Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> retainedReferences) {
        public Program {
            if (key == null || !key.startsWith("module:") || key.length() > 256) throw new IllegalArgumentException("A retained program must belong to a module");
            retainedReferences = java.util.Map.copyOf(retainedReferences);
            if (retainedReferences.size() > 128 || retainedReferences.values().stream().anyMatch(hash -> !hash.matches("[a-f0-9]{64}")))
                throw new IllegalArgumentException("Invalid retained resource identities");
            publicationLock = java.util.Objects.requireNonNull(publicationLock).deepCopy();
            publishedGraph = java.util.Objects.requireNonNull(publishedGraph).deepCopy();
        }
        @Override public JsonObject publicationLock() { return publicationLock.deepCopy(); }
        @Override public JsonObject publishedGraph() { return publishedGraph.deepCopy(); }
    }
}
