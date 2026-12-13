package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.ItemExplosiveContract;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import com.apeyron.theatron.api.world.WorldExplosionContract;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Predicate;
import org.bukkit.entity.Projectile;
import org.bukkit.util.Vector;

/**
 * Explosive projectiles Items launch ({@code theatron:item-explosives}) while they fly. Content owns them
 * because it owns the launch's attribution and its lifetimes; World owns what the impact does.
 *
 * <p>Paper keeps a fireball's acceleration power at vanilla's 0.1 and exposes no way to change it:
 * {@code setDirection} keeps the current speed and {@code setAcceleration} writes the velocity itself.
 * Left alone, every fireball drifts to its own terminal speed (about 1.9 blocks per tick; a charged
 * skull about 0.27). One module task, running only while something flies, holds each at its configured
 * speed along its current heading, and removes unexploded one that flew longer than
 * {@link ItemExplosiveContract#MAX_FLIGHT_TICKS}, whose owner was retired, or whose launching Extension
 * scope was retired. Server thread only.
 */
final class ItemExplosives {
    /** One projectile in flight and what its impact asks of World. */
    static final class Flight {
        final UUID playerId;
        final ExplosiveProjectile kind;
        final double speed;
        final double power;
        final boolean terrain;
        final String ability;
        /** The frame that launched it; the impact's frame is one level below. */
        final AbilityCausation launchFrame;
        final AbilityCausation impactFrame;
        /** Whether the launch's attribution is still current: player, generation and Content lifetime. */
        final BooleanSupplier owner;
        /** The Extension scope that launched it, captured when {@link #track} starts the flight inside the launch call. */
        BooleanSupplier scope = () -> true;
        final Vector heading;
        int age;

        Flight(UUID playerId, ExplosiveProjectile kind, double speed, double power, boolean terrain, String ability,
               AbilityCausation launchFrame, AbilityCausation impactFrame, BooleanSupplier owner, Vector heading) {
            this.playerId = Objects.requireNonNull(playerId); this.kind = Objects.requireNonNull(kind);
            this.speed = speed; this.power = power; this.terrain = terrain; this.ability = Objects.requireNonNull(ability);
            this.launchFrame = Objects.requireNonNull(launchFrame); this.impactFrame = Objects.requireNonNull(impactFrame);
            this.owner = Objects.requireNonNull(owner); this.heading = heading.clone();
        }
    }

    private final Consumer<Throwable> failure;
    private final Map<Projectile, Flight> flights = new LinkedHashMap<>();
    private WorldExplosionContract world;
    private MainThread main;
    private Registration task;

    ItemExplosives(Consumer<Throwable> failure) { this.failure = Objects.requireNonNull(failure, "failure"); }

    /** Whether an impact could be resolved: nothing launches without World. */
    boolean available() { return world != null && main != null; }

    /** The explosion provider came or went. Losing it removes everything in flight: none may land without its impact. */
    void bind(WorldExplosionContract provider, MainThread thread) {
        if (provider == null) retireAll();
        world = provider;
        main = thread;
    }

    /** Called inside the launch call: the flight outlives it, never the Extension that made it. */
    void track(Projectile projectile, Flight flight) {
        flight.scope = EffectInvocation.captureScope();
        flights.put(projectile, flight);
        if (task == null) task = main.repeating(1, 1, this::hold);
    }

    /**
     * The projectile landed: it is no longer held, and its flight, if it had one, is what lands. A flight
     * whose Extension was retired since the last hold lands with no effect.
     */
    Flight land(Projectile projectile) {
        var flight = flights.remove(projectile);
        stopIfIdle();
        return flight == null || flight.scope.getAsBoolean() ? flight : null;
    }

    /** Paper removed the projectile: nothing is left to hold or to land. */
    void forget(Projectile projectile) {
        if (flights.remove(projectile) != null) stopIfIdle();
    }

    /** World resolves the landing inside the launch's frame, so its hits and blocks are generated one level below it. */
    WorldExplosionContract.Exploded detonate(Flight flight, WorldLocation at, Optional<UUID> struck) {
        var provider = world;
        if (provider == null) throw new IllegalStateException("No explosion provider is available");
        var request = new WorldExplosionContract.Explosion(flight.playerId, at, struck, flight.kind, flight.power, flight.terrain,
            flight.ability);
        // Its terrain job asks both before every block, so it stops with the attribution or the Extension.
        BooleanSupplier current = () -> flight.owner.getAsBoolean() && flight.scope.getAsBoolean();
        return AbilityCausation.within(flight.launchFrame, () -> provider.explode(request, current));
    }

    /** Runs from the module task: every flight at its speed, or removed. */
    void hold() {
        for (var entry : List.copyOf(flights.entrySet())) {
            var projectile = entry.getKey();
            var flight = entry.getValue();
            if (flights.get(projectile) != flight) continue;
            try {
                if (!projectile.isValid() || projectile.isDead()) { flights.remove(projectile); continue; }
                if (++flight.age > ItemExplosiveContract.MAX_FLIGHT_TICKS || !flight.owner.getAsBoolean() || !flight.scope.getAsBoolean()) {
                    flights.remove(projectile);
                    projectile.remove();
                    continue;
                }
                var heading = projectile.getVelocity();
                if (!(heading.lengthSquared() > 1e-12)) heading = flight.heading.clone();
                projectile.setVelocity(heading.normalize().multiply(flight.speed));
            } catch (RuntimeException error) {
                flights.remove(projectile);
                report(error);
            }
        }
        stopIfIdle();
    }

    /** Logout, death or world change of the player removes what they launched. */
    void retirePlayer(UUID playerId) { remove(flight -> flight.playerId.equals(playerId)); }

    /** Publication retires the generation that launched every flight. */
    void retireAll() { remove(flight -> true); }

    void close() {
        retireAll();
        world = null;
        main = null;
    }

    int activeCount() { return flights.size(); }

    private void remove(Predicate<Flight> which) {
        var removed = new ArrayList<Projectile>();
        flights.entrySet().removeIf(entry -> which.test(entry.getValue()) && removed.add(entry.getKey()));
        stopIfIdle();
        // Removed once the map is settled: Paper reports each removal back through Content's entity listener.
        for (var projectile : removed) {
            try { projectile.remove(); }
            catch (RuntimeException error) { report(error); }
        }
    }

    private void stopIfIdle() {
        if (!flights.isEmpty() || task == null) return;
        Registration running = task;
        task = null;
        try { running.close(); }
        catch (RuntimeException error) { report(error); }
    }

    private void report(Throwable error) {
        try { failure.accept(error); }
        catch (RuntimeException ignored) { /* Diagnostics cannot keep a projectile flying. */ }
    }
}
