package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.flow.GameplayEventData;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

/** Keeps normalized event ownership and serialization in Flow; the host executes every node. */
final class GlobalWorkflowExecutor {
    private record Running(GlobalWorkflowJournal journal, CompletableFuture<FlowInvocationContract.Result> result) {}
    private final Set<Running> running = new HashSet<>();
    private final Supplier<FlowInvocationContract> host;
    private final Supplier<QuestRuntime> quests;
    private final FlowStateStore state;
    private final MainThread main;
    private final AsyncExecutor durable;
    GlobalWorkflowExecutor(Supplier<FlowInvocationContract> host, Supplier<QuestRuntime> quests, FlowStateStore state, MainThread main, AsyncExecutor durable) {
        this.host = host; this.quests = quests; this.state = state; this.main = main; this.durable = durable;
    }
    CompletableFuture<FlowInvocationContract.Result> run(GlobalWorkflow flow, GameplayEventRouter.Occurrence event, Set<String> blockedProgress) {
        var target = host.get();
        if (target == null) return CompletableFuture.completedFuture(FlowInvocationContract.Result.REFUSED);
        var values = new LinkedHashMap<String, Object>();
        if (event.type() == GameplayEventRouter.EventType.EXTENSION_EVENT) {
            event.values().forEach((key, value) -> { if (key.startsWith("extension.")) values.put(key, value); });
        } else {
            event.values().forEach((key, value) -> values.put("event." + key, value));
        }
        if (event.playerId() != null) {
            values.put("event.player", event.playerId().toString());
            values.put("player_uuid", event.playerId().toString()); values.put("player.uuid", event.playerId().toString());
            var player = org.bukkit.Bukkit.getPlayer(event.playerId());
            if (player != null) { values.put("player", player.getName()); values.put("player.name", player.getName()); }
        }
        var location = event.location(); WorldLocation origin = null;
        if (location != null && location.getWorld() != null) {
            values.put("world", location.getWorld().getName());
            values.put("x", location.getBlockX()); values.put("y", location.getBlockY()); values.put("z", location.getBlockZ());
            origin = new WorldLocation(location.getWorld().getUID(), location.getX(), location.getY(), location.getZ(), location.getYaw(), location.getPitch());
        }
        var journal = new GlobalWorkflowJournal(state, durable, quests, flow, event, blockedProgress);
        try {
            var occurrence = new EventOccurrence(event.playerId(), "out", Map.of("theatron:gameplay.event", new EntryValue.StructuredValue(GameplayEventData.TYPE_ID, GameplayEventData.capture(values, origin))));
            var result = target.invoke(flow.key(), flow.root(), occurrence, journal).toCompletableFuture();
            var call = new Running(journal, result); running.add(call);
            result.whenComplete((outcome, failure) -> main.execute(() -> { running.remove(call); journal.close(); }));
            return result;
        } catch (RuntimeException failure) { journal.close(); return CompletableFuture.failedFuture(failure); }
    }
    void cancelAll() { for (var call : List.copyOf(running)) cancel(call); }
    private void cancel(Running call) { running.remove(call); call.journal().close(); call.result().cancel(false); }
}
