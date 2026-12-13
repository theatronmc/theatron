package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import org.bukkit.Location;
import org.bukkit.entity.Player;

import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.function.Consumer;
import java.util.concurrent.CopyOnWriteArrayList;
import com.apeyron.theatron.api.Registration;
import java.util.Collection;
import java.util.HashMap;
import java.util.UUID;
import java.util.Map;

final class NpcFlowTriggerRuntime implements FlowTriggerRuntime {
    /** Each NPC start runs its own program under its own durable cooldown. */
    private enum NpcStart {
        // The right-click prefix predates the other starts; stored cooldowns keep it.
        RIGHT_CLICK("event.npc-right-click", "right-click", 1),
        LEFT_CLICK("event.npc-left-click", "left-click", 1),
        DAMAGED("event.npc-damaged", "damaged", 1),
        PROXIMITY("event.npc-proximity", "proximity", 30);

        private final String nodeType;
        private final String cooldownPrefix;
        private final int defaultCooldownSeconds;

        NpcStart(String nodeType, String cooldownPrefix, int defaultCooldownSeconds) {
            this.nodeType = nodeType; this.cooldownPrefix = cooldownPrefix; this.defaultCooldownSeconds = defaultCooldownSeconds;
        }
    }
    private static final int DEFAULT_PROXIMITY_RADIUS = 4, MIN_PROXIMITY_RADIUS = 1, MAX_PROXIMITY_RADIUS = 16;
    private final ScopedWorkflowStore flowStore;
    private final ScopedWorkflowExecutor runner;
    private final FlowStateStore stateStore;
    private final com.apeyron.theatron.api.MainThread main;
    private final com.apeyron.theatron.api.AsyncExecutor durable;
    private final LongSupplier clock;
    private final Supplier<com.apeyron.theatron.api.quest.QuestRuntime> quests;
    private final CopyOnWriteArrayList<Consumer<NpcInteraction>> interactionListeners = new CopyOnWriteArrayList<>();

    NpcFlowTriggerRuntime(ScopedWorkflowStore flowStore, ScopedWorkflowExecutor runner, FlowStateStore stateStore,
        Supplier<com.apeyron.theatron.api.quest.QuestRuntime> quests, LongSupplier clock,
        com.apeyron.theatron.api.MainThread main, com.apeyron.theatron.api.AsyncExecutor durable) {
        this.flowStore = flowStore; this.runner = runner; this.stateStore = stateStore;
        this.quests = quests; this.clock = clock; this.main = main; this.durable = durable;
    }

    /** Only right-click is an interaction: it alone reaches quests and the global interaction event. */
    @Override
    public void npcRightClick(String ownerKey, String ownerLabel, Player player, Location location) {
        String occurrenceId = "npc-interaction:" + UUID.randomUUID();
        NpcInteraction interaction = new NpcInteraction(player.getUniqueId(), ownerKey, occurrenceId);
        interactionListeners.forEach(listener -> listener.accept(interaction));
        com.apeyron.theatron.api.quest.QuestRuntime questRuntime = quests.get();
        if (questRuntime != null) questRuntime.npcInteracted(player.getUniqueId(), ownerKey,
            occurrenceId);
        run(NpcStart.RIGHT_CLICK, ownerKey, ownerLabel, player, location);
    }

    @Override
    public void npcLeftClick(String ownerKey, String ownerLabel, Player player, Location location) {
        run(NpcStart.LEFT_CLICK, ownerKey, ownerLabel, player, location);
    }

    @Override
    public void npcDamaged(String ownerKey, String ownerLabel, Player player, Location location) {
        run(NpcStart.DAMAGED, ownerKey, ownerLabel, player, location);
    }

    @Override
    public void npcProximity(String ownerKey, String ownerLabel, Player player, Location location) {
        run(NpcStart.PROXIMITY, ownerKey, ownerLabel, player, location);
    }

    @Override
    public Map<String, Integer> npcProximityRadii() { return flowStore.npcProximityRadii(); }

    /** The clamped radius of every NPC owner whose workflow starts on proximity; the store derives it on replacement. */
    static Map<String, Integer> proximityRadii(Collection<ScopedWorkflow> flows) {
        Map<String, Integer> radii = new HashMap<>();
        for (ScopedWorkflow flow : flows) {
            ScopedWorkflow.Trigger start = flow.scope().equals("npc") ? flow.trigger(NpcStart.PROXIMITY.nodeType) : null;
            if (start != null) radii.put(flow.ownerKey(), Math.clamp(
                number(start.config(), "radius", DEFAULT_PROXIMITY_RADIUS), MIN_PROXIMITY_RADIUS, MAX_PROXIMITY_RADIUS));
        }
        return Map.copyOf(radii);
    }

    @Override public Registration onNpcRightClick(Consumer<NpcInteraction> listener) {
        interactionListeners.add(listener);
        return () -> interactionListeners.remove(listener);
    }

    private void run(NpcStart type, String ownerKey, String ownerLabel, Player player, Location location) {
        ScopedWorkflow flow = flowStore.get("npc", ownerKey);
        if (flow == null) return;
        ScopedWorkflow.Trigger start = flow.trigger(type.nodeType);
        if (start == null) return;
        long now = clock.getAsLong();
        long cooldown = Math.max(0, number(start.config(), "cooldownSeconds", type.defaultCooldownSeconds)) * 1_000L;
        String cooldownKey = type.cooldownPrefix + ":" + stateStore.activeDeploymentId() + ":" + player.getUniqueId()
            + ":" + ownerKey + ":" + start.id();
        Location captured = location.clone();
        durable.execute(() -> {
            if (stateStore.tryDelay(cooldownKey, now, now + cooldown))
                main.execute(() -> runner.run(flow, start, player, captured, ownerLabel));
        });
    }

    private static int number(com.google.gson.JsonObject source, String key, int fallback) {
        try { return source.has(key) ? source.get(key).getAsInt() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
}
