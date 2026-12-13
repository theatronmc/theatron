package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery;
import com.apeyron.theatron.api.quest.QuestReadContract;
import com.apeyron.theatron.api.quest.QuestRewardContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;

/** Resolves only the current namespace's persisted latch; the original module owns receipt recovery. */
final class QuestRewardRuntime implements QuestRewardContract, AutoCloseable {
    private final BiFunction<UUID, String, Optional<QuestCompletionDispatcher.CommittedCompletion>> completion;
    private final QuestCompletionRewardDelivery delivery;
    private final BooleanSupplier serverThread;
    private boolean active = true;

    QuestRewardRuntime(BiFunction<UUID, String, Optional<QuestCompletionDispatcher.CommittedCompletion>> completion,
                       QuestCompletionRewardDelivery delivery, BooleanSupplier serverThread) {
        this.completion = Objects.requireNonNull(completion);
        this.delivery = Objects.requireNonNull(delivery);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public EffectOperation<QuestCompletionRewardDelivery.DispatchResult> submit(Request request) {
        requireThread();
        if (!active) throw new IllegalStateException("Quest rewards are closed");
        Objects.requireNonNull(request, "request");
        if (!QuestReadContract.QUEST_KIND.equals(request.quest().kind()))
            throw new IllegalArgumentException("Quest reference required");
        var committed = completion.apply(request.playerId(), request.quest().key())
            .orElseThrow(() -> new IllegalArgumentException("Quest has no committed completion for this player"));
        if (!committed.occurrence().playerId().equals(request.playerId())
            || !committed.occurrence().questKey().equals(request.quest().key())
            || !committed.occurrence().occurrenceId().equals(request.completionId()))
            throw new IllegalArgumentException("Quest completion does not match this request");
        if (!REWARD_KIND.equals(request.reward().kind())) throw new IllegalArgumentException("Quest reward reference required");
        var action = committed.plan().actions().stream().filter(candidate ->
            QuestRewardContract.referenceKey(request.quest().key(), candidate.key()).equals(request.reward().key())
            && (candidate.nodeType().equals("action.quest-reward-item") || candidate.nodeType().equals("action.quest-reward-experience")))
            .findFirst().orElseThrow(() -> new IllegalArgumentException("Reward is not declared by the committed completion plan"));
        return new EffectOperation<>(UUID.randomUUID(), delivery.request(committed, action.key()));
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Quest rewards require the server thread");
    }
    /** Accepted authorizations remain owned by Quest; closing this boundary cannot roll them back. */
    @Override public void close() { requireThread(); active = false; }
}
