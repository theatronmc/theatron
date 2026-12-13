package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;

/** One Quest action receipt per occurrence, even when several execution paths reach the same node. */
final class QuestActionJournal implements InvocationJournal {
    private final InvocationJournal storage;
    private final Set<String> actions;
    private final Map<String, String> paths = new ConcurrentHashMap<>();
    private final Map<String, CompletableFuture<Admission>> pending = new ConcurrentHashMap<>();
    QuestActionJournal(InvocationJournal storage, Set<String> actions) {
        this.storage = storage; this.actions = Set.copyOf(actions);
    }
    @Override public CompletionStage<Admission> begin(String stepId, String nodeId) {
        if (!actions.contains(nodeId)) return storage.begin(stepId, nodeId);
        String key = actionKey(nodeId);
        paths.put(stepId, key);
        var outcome = new CompletableFuture<Admission>();
        var previous = pending.putIfAbsent(key, outcome);
        if (previous != null) return previous.minimalCompletionStage();
        try {
            return storage.begin(key, nodeId).whenComplete((admission, error) -> {
                if (error != null) outcome.completeExceptionally(error);
                else if (admission != Admission.Execute.INSTANCE) outcome.complete(admission);
            });
        } catch (RuntimeException error) {
            outcome.completeExceptionally(error); throw error;
        }
    }
    @Override public CompletionStage<Boolean> complete(String stepId, ExecutionOutcome.Completed outcome, Map<String, EntryValue> inputs) {
        String key = paths.get(stepId);
        if (key == null) return storage.complete(stepId, outcome, inputs);
        var snapshot = Map.copyOf(inputs);
        try {
            return storage.complete(key, outcome, snapshot).whenComplete((committed, error) -> {
                var waiters = pending.get(key);
                if (error != null) waiters.completeExceptionally(error);
                else waiters.complete(Boolean.TRUE.equals(committed) ? new Admission.Replay(outcome, snapshot) : Admission.Refuse.INSTANCE);
            });
        } catch (RuntimeException error) {
            pending.get(key).completeExceptionally(error); throw error;
        }
    }
    private static String actionKey(String id) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(("quest-action:" + id).getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
}
