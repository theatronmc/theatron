package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

/** Owns scoped invocation lifetime; execution itself belongs exclusively to the extension host. */
final class ScopedWorkflowExecutor {
    private record Running(UUID player, FlowRewardJournal journal, CompletableFuture<FlowInvocationContract.Result> result) {}
    private final Set<Running> running = new HashSet<>();
    private final Supplier<FlowInvocationContract> host;
    private final ScopedWorkflowStore store;
    private final FlowStateStore state;
    private final MainThread main;
    private final AsyncExecutor durable;
    ScopedWorkflowExecutor(Supplier<FlowInvocationContract> host, ScopedWorkflowStore store, FlowStateStore state, MainThread main, AsyncExecutor durable) {
        this.host = host; this.store = store; this.state = state; this.main = main; this.durable = durable;
    }
    void run(ScopedWorkflow flow, ScopedWorkflow.Trigger trigger, Player player, Location location, String label) {
        if (!store.owns(flow) || player == null || !player.isOnline() || location == null || location.getWorld() == null) return;
        var target = host.get(); if (target == null) return;
        var playerId = player.getUniqueId(); var values = new HashMap<String, EntryValue>();
        put(values, "playername", player.getName()); put(values, "playeruuid", playerId.toString());
        put(values, "worldname", location.getWorld().getName()); put(values, "ownerlabel", label); put(values, "ownerkey", flow.ownerKey());
        values.put("theatron:gameplay.x", new EntryValue.IntegerValue(location.getBlockX()));
        values.put("theatron:gameplay.y", new EntryValue.IntegerValue(location.getBlockY()));
        values.put("theatron:gameplay.z", new EntryValue.IntegerValue(location.getBlockZ()));
        values.put("theatron:gameplay.origin", new EntryValue.StructuredValue(WorldLocation.TYPE_ID,
            new WorldLocation(location.getWorld().getUID(), location.getX(), location.getY(), location.getZ(), location.getYaw(), location.getPitch()).toJson()));
        if (flow.scope().equals("npc")) values.put("theatron:gameplay.npc", new EntryValue.ReferenceValue("theatron:npc", flow.ownerKey()));
        var journal = new FlowRewardJournal(state, durable, playerId, flow.scope() + ":" + flow.ownerKey(), trigger.rewards(), System::currentTimeMillis);
        try {
            var future = target.invoke(trigger.graphKey(), trigger.root(), new EventOccurrence(playerId, "out", values), journal).toCompletableFuture();
            var invocation = new Running(playerId, journal, future); running.add(invocation);
            future.whenComplete((result, failure) -> main.execute(() -> { running.remove(invocation); journal.close(); }));
        } catch (RuntimeException failed) { journal.close(); }
    }
    void cancelPlayer(UUID player) { for (var call : List.copyOf(running)) if (call.player().equals(player)) cancel(call); }
    void cancelAll() { for (var call : List.copyOf(running)) cancel(call); }
    private void cancel(Running call) { running.remove(call); call.journal().close(); call.result().cancel(false); }
    private static void put(Map<String, EntryValue> values, String key, String value) { values.put("theatron:gameplay." + key, new EntryValue.StringValue(value)); }
}
