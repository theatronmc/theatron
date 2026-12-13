package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointRuntime;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerRespawnEvent;

import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

final class FlowListener implements Listener {
    private static final int DEFAULT_POINT_RADIUS = 3;
    private static final int MAX_POINT_RADIUS = 128;

    private final ScopedWorkflowStore flows;
    private final ScopedWorkflowExecutor runner;
    private final Supplier<RuntimeRegionRuntime> regions;
    private final Supplier<WorldPointRuntime> points;
    private final FlowStateStore state;
    private final Executor async;
    private final com.apeyron.theatron.api.MainThread mainThread;
    private final Map<UUID, Set<String>> insidePoints = new HashMap<>();

    FlowListener(
        ScopedWorkflowStore flows,
        ScopedWorkflowExecutor runner,
        Supplier<RuntimeRegionRuntime> regions,
        Supplier<WorldPointRuntime> points,
        FlowStateStore state
    ) {
        this(flows, runner, regions, points, state, Runnable::run, new DirectMainThread());
    }

    FlowListener(
        ScopedWorkflowStore flows,
        ScopedWorkflowExecutor runner,
        Supplier<RuntimeRegionRuntime> regions,
        Supplier<WorldPointRuntime> points,
        FlowStateStore state,
        Executor async,
        com.apeyron.theatron.api.MainThread mainThread
    ) {
        this.flows = flows;
        this.runner = runner;
        this.regions = regions;
        this.points = points;
        this.state = state;
        this.async = async == null ? Runnable::run : async;
        this.mainThread = mainThread == null ? new DirectMainThread() : mainThread;
    }

    void tick() {
        for (org.bukkit.entity.Player player : Bukkit.getOnlinePlayers()) {
            runPointMovement(player, player.getLocation());
        }
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        for (WorldPoint point : spawnPoints()) {
            ScopedWorkflow flow = flows.get("spawn", point.key());
            if (flow == null) continue;
            String stateKey = state.activeDeploymentId() + ":" + event.getPlayer().getUniqueId()
                + ":" + point.key() + ":first-entry";
            CompletableFuture.supplyAsync(() -> state.markFirst(stateKey), async).thenAccept(first -> {
                if (first) mainThread.execute(() -> run(flow, "event.spawn-first-entry", event.getPlayer(), event.getPlayer().getLocation(), point.key(), point.label()));
            });
        }
    }

    @EventHandler
    public void onRespawn(PlayerRespawnEvent event) {
        for (WorldPoint point : spawnPoints()) {
            ScopedWorkflow flow = flows.get("spawn", point.key());
            if (flow != null) run(flow, "event.spawn-respawn", event.getPlayer(), event.getRespawnLocation(), point.key(), point.label());
        }
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        clearPlayer(event.getPlayer().getUniqueId());
    }

    @EventHandler
    public void onDeath(PlayerDeathEvent event) {
        clearPlayer(event.getEntity().getUniqueId());
    }

    @EventHandler
    public void onWorldChange(PlayerChangedWorldEvent event) {
        insidePoints.remove(event.getPlayer().getUniqueId());
    }

    private void clearPlayer(UUID playerId) {
        runner.cancelPlayer(playerId);
        insidePoints.remove(playerId);
    }

    void onRegionMembership(RuntimeRegionRuntime.MembershipTransition transition) {
        if (!transition.isGameplay()) return;
        RuntimeRegionRuntime runtime = regions.get();
        if (runtime == null) return;
        org.bukkit.entity.Player player = Bukkit.getPlayer(transition.playerId());
        if (player == null) return;
        Location location = player.getLocation();
        List<RuntimeRegion> all = runtime.snapshot().stream()
            .sorted(Comparator.comparingInt(RuntimeRegion::priority).reversed().thenComparing(RuntimeRegion::key))
            .toList();
        for (RuntimeRegion region : all) {
            if (!transition.current().contains(region.key())) continue;
            ScopedWorkflow flow = flows.get("region", region.key());
            if (flow == null) continue;
            if (transition.entered().contains(region.key())) run(flow, "event.region-enter", player, location, region.key(), flow.ownerLabel());
            runInside(flow, player, location, region.key(), flow.ownerLabel());
        }
        for (RuntimeRegion region : all) {
            if (!transition.exited().contains(region.key())) continue;
            ScopedWorkflow flow = flows.get("region", region.key());
            if (flow != null) run(flow, "event.region-exit", player, location, region.key(), flow.ownerLabel());
        }
    }

    private void runPointMovement(org.bukkit.entity.Player player, Location location) {
        WorldPointRuntime runtime = points.get();
        if (runtime == null) return;
        Set<String> current = new HashSet<>();
        for (WorldPoint point : runtime.snapshot()) {
            if (!"poi".equals(point.kind())) continue;
            if (!near(location, point)) continue;
            current.add(point.key());
            Set<String> previous = insidePoints.getOrDefault(player.getUniqueId(), Set.of());
            if (previous.contains(point.key())) continue;
            ScopedWorkflow flow = flows.get("point", point.key());
            if (flow != null) run(flow, "event.point-proximity", player, location, point.key(), point.label());
        }
        insidePoints.put(player.getUniqueId(), current);
    }

    private void runInside(ScopedWorkflow flow, org.bukkit.entity.Player player, Location location, String ownerKey, String ownerLabel) {
        ScopedWorkflow.Trigger start = startNode(flow, "event.region-inside");
        if (start == null) return;
        String clockKey = state.activeDeploymentId() + ":" + player.getUniqueId() + ":" + ownerKey + ":" + start.id();
        long now = System.currentTimeMillis();
        long cooldownMs = Math.max(1, number(start.config(), "cooldownSeconds", 5)) * 1_000L;
        CompletableFuture.supplyAsync(() -> state.tryDelay(clockKey, now, now + cooldownMs), async).thenAccept(allowed -> {
            if (allowed) mainThread.execute(() -> run(flow, start.nodeType(), player, location, ownerKey, ownerLabel));
        });
    }

    private void run(ScopedWorkflow flow, String startType, org.bukkit.entity.Player player, Location location, String ownerKey, String ownerLabel) {
        ScopedWorkflow.Trigger start = startNode(flow, startType);
        if (start == null || location == null) return;
        runner.run(flow, start, player, location, ownerLabel);
    }

    private static ScopedWorkflow.Trigger startNode(ScopedWorkflow flow, String nodeType) {
        return flow.trigger(nodeType);
    }

    private List<WorldPoint> spawnPoints() {
        WorldPointRuntime runtime = points.get();
        if (runtime == null) return List.of();
        return runtime.snapshot().stream().filter(point -> "spawn".equals(point.kind())).toList();
    }

    private static boolean near(Location location, WorldPoint point) {
        if (location.getWorld() == null) return false;
        if (point.world() != null && !point.world().equals(location.getWorld().getName())) return false;
        int radius = Math.max(1, Math.min(MAX_POINT_RADIUS, number(point.config(), "radius", DEFAULT_POINT_RADIUS)));
        double dx = location.getX() - (point.x() + 0.5);
        double dz = location.getZ() - (point.z() + 0.5);
        return dx * dx + dz * dz <= (double) radius * radius;
    }

    private static int number(JsonObject source, String key, int fallback) {
        JsonElement value = source.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) return fallback;
        return value.getAsInt();
    }

    private static final class DirectMainThread implements com.apeyron.theatron.api.MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public com.apeyron.theatron.api.Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
        @Override public com.apeyron.theatron.api.Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }
}
