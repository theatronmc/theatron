package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.flow.InvocationOutcomeCodec;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/** Preserves event deduplication, captured Quest eligibility and exact completed branches across restart. */
final class GlobalWorkflowJournal implements InvocationJournal, AutoCloseable {
    private final FlowStateStore state;
    private final AsyncExecutor durable;
    private final Supplier<QuestRuntime> quests;
    private final GlobalWorkflow flow;
    private final UUID player;
    private final Set<String> blocked;
    private final String deployment, prefix;
    private final FlowRewardJournal rewards;
    private final Map<String, String> pending = new ConcurrentHashMap<>();
    private final AtomicBoolean closed = new AtomicBoolean();
    GlobalWorkflowJournal(FlowStateStore state, AsyncExecutor durable, Supplier<QuestRuntime> quests,
                          GlobalWorkflow flow, GameplayEventRouter.Occurrence event, Set<String> blocked) {
        this.state = state; this.durable = durable; this.quests = quests; this.flow = flow; this.player = event.playerId(); this.blocked = Set.copyOf(blocked);
        deployment = state.activeDeploymentId();
        prefix = "global:" + deployment + ":" + Base64.getUrlEncoder().withoutPadding().encodeToString((flow.key() + "\n" + event.id() + "\n" + player).getBytes(java.nio.charset.StandardCharsets.UTF_8)) + ":";
        rewards = new FlowRewardJournal(state, durable, player, flow.ownerKey(), flow.rewards(), System::currentTimeMillis);
    }
    @Override public CompletionStage<Admission> begin(String stepId, String nodeId) {
        if (closed.get()) return CompletableFuture.completedFuture(Admission.Refuse.INSTANCE);
        var variable = flow.writes().get(nodeId); var quest = quests.get();
        if (variable != null && (blocked.contains(variable) || quest != null && quest.blockedProgressVariables(player).contains(variable)))
            return CompletableFuture.completedFuture(Admission.StopBranch.INSTANCE);
        if (!flow.durableNodes().contains(nodeId)) return rewards.begin(stepId, nodeId);
        return async(() -> {
            if (closed.get() || !deployment.equals(state.activeDeploymentId()) || !state.isAvailable()) return Admission.Refuse.INSTANCE;
            String key = prefix + stepId, saved = state.outcome(key);
            if (saved != null) return InvocationOutcomeCodec.decode(saved);
            if (state.isAmbiguous(key) || !state.reserve(key)) return Admission.Refuse.INSTANCE;
            pending.put(stepId, key);
            if (closed.get()) { pending.remove(stepId); state.markAmbiguous(key); return Admission.Refuse.INSTANCE; }
            return Admission.Execute.INSTANCE;
        });
    }
    @Override public CompletionStage<Boolean> complete(String stepId, ExecutionOutcome.Completed outcome, Map<String, EntryValue> inputs) {
        String key = pending.remove(stepId);
        if (key == null) return rewards.complete(stepId, outcome, inputs);
        return async(() -> {
            if (closed.get() || !deployment.equals(state.activeDeploymentId())) { state.markAmbiguous(key); return false; }
            try {
                boolean accepted = state.completeOutcome(key, InvocationOutcomeCodec.encode(outcome, inputs));
                if (!accepted) state.markAmbiguous(key);
                return accepted;
            } catch (RuntimeException failure) {
                state.markAmbiguous(key);
                throw failure;
            }
        });
    }
    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        rewards.close();
        durable.execute(() -> pending.forEach((step, key) -> { if (pending.remove(step, key)) state.markAmbiguous(key); }));
    }
    private <T> CompletionStage<T> async(Supplier<T> task) {
        var result = new CompletableFuture<T>();
        try { durable.execute(() -> { try { result.complete(task.get()); } catch (RuntimeException failure) { result.completeExceptionally(failure); } }); }
        catch (RuntimeException failure) { result.completeExceptionally(failure); }
        return result.minimalCompletionStage();
    }
}
