package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.conversation.ConversationActionExecutor;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import org.bukkit.entity.Player;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Supplier;

/** Dialogue traversal stays in its module; only its compiled action program runs in the host. */
final class ConversationGraphExecutor implements ConversationActionExecutor {
    static final String SPEAKER_CALLED = "theatron:conversation.speaker-called";
    static final String SPEAKER_CONTEXT = "theatron:gameplay.npc";
    private final Supplier<FlowInvocationContract> invocations;
    private final FlowStateStore state;
    private final MainThread main;
    private final AsyncExecutor durable;
    ConversationGraphExecutor(Supplier<FlowInvocationContract> invocations, FlowStateStore state, MainThread main, AsyncExecutor durable) {
        this.invocations = invocations; this.state = state; this.main = main; this.durable = durable;
    }
    @Override public CompletionStage<Boolean> execute(Player player, String conversationKey, String nodeId, String speakerKey, Action action) {
        var completion = new CompletableFuture<Boolean>();
        var playerId = player.getUniqueId();
        String deployment = state.activeDeploymentId();
        String receipt = "reward:" + deployment + ":" + playerId + ":" + receiptPart(conversationKey) + ":" + receiptPart(nodeId);
        Runnable invoke = () -> {
            FlowInvocationContract host = invocations.get();
            if (host == null || !deployment.equals(state.activeDeploymentId())) {
                finish(completion, receipt, action, FlowInvocationContract.Result.REFUSED); return;
            }
            Map<String, EntryValue> values;
            try { values = context(host, action, speakerKey); }
            catch (RuntimeException failure) { values = null; }
            if (values == null) { finish(completion, receipt, action, FlowInvocationContract.Result.REFUSED); return; }
            try {
                host.invoke(action.graphKey(), action.root(), new EventOccurrence(playerId, "out", values))
                    .whenComplete((success, error) -> finish(completion, receipt, action, error == null && success != null ? success : FlowInvocationContract.Result.FAILED));
            } catch (RuntimeException failure) { finish(completion, receipt, action, FlowInvocationContract.Result.FAILED); }
        };
        if (action.rewardMode() == RewardMode.ALWAYS) invoke.run();
        else {
            try { durable.execute(() -> {
                // Ambiguous effects are not automatically replayed, including cooldown rewards.
                boolean reserved = !state.isAmbiguous(receipt) && (action.rewardMode() == RewardMode.COOLDOWN_PER_PLAYER
                    ? state.reserveCooldown(receipt, System.currentTimeMillis()) : state.reserve(receipt));
                if (!reserved) completion.complete(false); else main.execute(invoke);
            }); } catch (RuntimeException failure) { completion.complete(false); }
        }
        return completion.minimalCompletionStage();
    }
    /**
     * An occurrence carries exactly what its root declares. The speaker start entry takes the session speaker as
     * the NPC context, like an NPC Flow's owner; every other root keeps its empty context. Null refuses the call
     * before execution: a speaker program cannot run in a session without a speaker.
     */
    private static Map<String, EntryValue> context(FlowInvocationContract host, Action action, String speakerKey) {
        if (!SPEAKER_CALLED.equals(host.eventEntry(action.graphKey(), action.root()))) return Map.of();
        return speakerKey == null ? null : Map.of(SPEAKER_CONTEXT, new EntryValue.ReferenceValue("theatron:npc", speakerKey));
    }
    private static String receiptPart(String value) {
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
    private void finish(CompletableFuture<Boolean> completion, String receipt, Action action, FlowInvocationContract.Result result) {
        boolean success = result == FlowInvocationContract.Result.COMPLETED;
        if (action.rewardMode() == RewardMode.ALWAYS) { completion.complete(success); return; }
        try { durable.execute(() -> {
            boolean committed = false;
            if (success) committed = action.rewardMode() == RewardMode.COOLDOWN_PER_PLAYER
                ? state.completeCooldownReservation(receipt, System.currentTimeMillis() + action.cooldownSeconds() * 1000)
                : state.completeReservation(receipt);
            else if (result == FlowInvocationContract.Result.REFUSED) state.cancelReservation(receipt);
            else state.markAmbiguous(receipt);
            completion.complete(success && committed);
        }); } catch (RuntimeException failure) { completion.complete(false); }
    }
}
