package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RegionEventsContract;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipTransition;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Observes the module's one membership stream; owns no geometry or membership cache. */
final class RegionEventsRuntime implements RegionEventsContract, AutoCloseable {
    static final int MAX_SUBSCRIPTIONS = 512;
    private final Function<String, String> resourceKeyForRegion;
    private final Function<String, UUID> loadedWorldId;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Set<Subscription> subscriptions = new LinkedHashSet<>();
    private boolean active = true;

    RegionEventsRuntime(Function<String, String> resourceKeyForRegion, Function<String, UUID> loadedWorldId,
                        BooleanSupplier serverThread, Logger logger) {
        this.resourceKeyForRegion = Objects.requireNonNull(resourceKeyForRegion);
        this.loadedWorldId = Objects.requireNonNull(loadedWorldId);
        this.serverThread = Objects.requireNonNull(serverThread);
        this.logger = Objects.requireNonNull(logger);
    }

    @Override public Registration subscribe(Kind kind, RuntimeResourceReference region, Consumer<Occurrence> listener) {
        requireThread();
        if (!active) throw new IllegalStateException("Region event contract is closed");
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(region, "region");
        Objects.requireNonNull(listener, "listener");
        if (!RegionReadContract.REGION_KIND.equals(region.kind()))
            throw new IllegalArgumentException("A Region resource reference is required");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS)
            throw new IllegalStateException("Region event subscription budget exceeded");
        var subscription = new Subscription(kind, region, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    void membership(MembershipTransition transition) {
        requireThread();
        Objects.requireNonNull(transition, "transition");
        if (!active || !transition.isGameplay() || subscriptions.isEmpty()
            || (transition.entered().isEmpty() && transition.exited().isEmpty())) return;
        var at = Objects.requireNonNull(transition.position(), "position");
        UUID worldId = loadedWorldId.apply(at.world());
        if (worldId == null) {
            logger.warning("Region transition world is unavailable; no extension event emitted");
            return;
        }
        var position = new BlockPosition(worldId, at.x(), at.y(), at.z());
        var occurrences = new ArrayList<Occurrence>();
        // Freeze identities before callbacks can replace the active projection.
        collect(occurrences, transition.exited(), Kind.EXIT, transition.playerId(), position);
        collect(occurrences, transition.entered(), Kind.ENTER, transition.playerId(), position);
        for (var occurrence : occurrences) {
            for (var subscription : List.copyOf(subscriptions)) {
                if (!active) return;
                if (!subscriptions.contains(subscription) || subscription.kind != occurrence.kind()
                    || !subscription.region.equals(occurrence.region())) continue;
                try { subscription.listener.accept(occurrence); }
                catch (RuntimeException failure) {
                    logger.log(Level.WARNING, "Extension Region subscription failed", failure);
                }
            }
        }
    }

    private void collect(List<Occurrence> result, Set<String> authoredKeys, Kind kind, UUID playerId, BlockPosition position) {
        for (String key : authoredKeys.stream().sorted().toList()) {
            String resourceKey = resourceKeyForRegion.apply(key);
            if (resourceKey != null) result.add(new Occurrence(kind, playerId,
                new RuntimeResourceReference(RegionReadContract.REGION_KIND, resourceKey), position));
        }
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Region events require the server thread");
    }

    @Override public void close() { active = false; subscriptions.clear(); }

    // Each call owns an independent registration, even for the same callback.
    private static final class Subscription {
        final Kind kind;
        final RuntimeResourceReference region;
        final Consumer<Occurrence> listener;
        Subscription(Kind kind, RuntimeResourceReference region, Consumer<Occurrence> listener) {
            this.kind = kind; this.region = region; this.listener = listener;
        }
    }
}
