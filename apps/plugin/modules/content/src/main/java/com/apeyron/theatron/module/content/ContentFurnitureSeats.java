package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureReference;
import com.apeyron.theatron.api.content.FurnitureSeatContract;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.content.ContentFurnitureSpotRequests.Refusal;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerTeleportEvent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Seats on placed furniture, and {@code theatron:furniture-seats}. Server thread; module-scoped with {@link ContentFurnitureRuntime}.
 * An admitted click (not sneaking) or an Extension's request reserves one of the instance's seats for the player, decided at
 * admission: one player per seat, one seat per player. A later tick's unit of the shared budget ({@code SEATS} lane) rechecks the
 * reservation and mounts the player on the seat's own entity through a real {@code EntityMountEvent}, so protection (a region's
 * ride rule, for one) decides; a refused or failed mount releases the reservation. A seat is released on every way its player
 * leaves it (dismount, death, logout, teleport, world change) and every way its instance stops being usable (removal, unload,
 * conflict, a retired or changed profile, Content stopping). A release seen inside a Paper event (a death or teleport that stood,
 * a state change, an unload) is made in memory at once and the player taken off from a later {@code SEATS} unit, after any view
 * that release ends. Content's own ejection moves the player to a validated safe cell near the seat, never elsewhere; a removal
 * with a seated player and no such cell is refused. Nothing here is saved: after a restart every seat is free, and a player found
 * riding a furniture entity nobody holds is taken off it, as is every player riding one at logout and when Content stops.
 * Extensions see each mount that held as one {@code SEATED} and its release as the one {@code STOOD_UP} that follows it.
 */
final class ContentFurnitureSeats implements FurnitureSeatContract, ContentFurnitureOccupancy, AutoCloseable {

    /** Why a seat stopped being held, or a reservation ended before its mount. */
    enum Release {
        DISMOUNTED, DIED, LOGGED_OUT, TELEPORTED, CHANGED_WORLD, REMOVED, UNLOADED, CONFLICTED, RETIRED, STOPPED, REFUSED, FAILED, STALE,
        /** The instance entered a state that switches its seats off. */
        STATE
    }

    /** Mounts the player on the seat's entity; tests replace it to fail. */
    interface Mounter {
        boolean mount(Entity seat, Player player);
    }

    private record SeatKey(UUID instanceId, int seat) {}

    /** A seat released inside an event whose player may still ride its entity; {@code record} is the instance as it was then. */
    private record PutDown(Holding holding, ContentFurnitureInstance record, boolean toSafety, long window) {}

    /** One reservation, then one seat once mounted. */
    private static final class Holding {
        final UUID playerId;
        final UUID instanceId;
        final UUID worldId;
        final int seat;
        final UUID entityId;
        final UUID interactionId;
        final FurnitureReference furniture;
        final ActiveContentRuntime.Generation generation;
        final long window;
        final CompletableFuture<Seated> completion = new CompletableFuture<>();
        boolean seated;

        Holding(UUID playerId, ContentFurnitureInstance record, int seat, UUID entityId, UUID interactionId,
                ActiveContentRuntime.Generation generation, long window) {
            this.playerId = playerId; this.instanceId = record.instanceId(); this.worldId = record.anchor().worldId();
            this.seat = seat; this.entityId = entityId; this.interactionId = interactionId;
            this.furniture = ContentFurnitureEvents.reference(record); this.generation = generation; this.window = window;
        }
    }

    private final ContentFurnitureRuntime furniture;
    private final ContentFurnitureInteractions interactions;
    private final ContentFurnitureEvents events;
    private final ActiveContentRuntime content;
    private final ContentBlockBudget budget;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Map<UUID, Holding> byPlayer = new LinkedHashMap<>();
    private final Map<SeatKey, Holding> bySeat = new HashMap<>();
    private final ArrayDeque<Holding> mounts = new ArrayDeque<>();
    private final Map<UUID, PutDown> putDowns = new LinkedHashMap<>();
    private Mounter mounter = Entity::addPassenger;
    private Predicate<UUID> viewEnding = player -> false;
    private Consumer<Player> endViews = player -> {};
    private BiConsumer<UUID, Release> releases = (player, release) -> {};
    /** A player another kind of occupancy holds (lying on a bed) takes no seat. */
    private Predicate<UUID> elsewhere = player -> false;
    /** The mount Content is making now: the only mount onto a furniture entity the guard lets through. */
    private Holding mounting;
    /** The seat Content is taking back now: its dismount is not the player's own. */
    private Holding ejecting;
    private boolean closed;

    /** Reservations and releases are made inside events; mounts and put-downs run from a later tick, one player a unit. */
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.SEATS) {
        @Override boolean ready(long due) { return !closed && (putDown(due) != null || mountDue(due)); }

        @Override boolean pending() { return !closed && (!mounts.isEmpty() || !putDowns.isEmpty()); }

        @Override int run(long due) {
            PutDown next = putDown(due);
            if (next != null) {
                putDowns.remove(next.holding.playerId);
                putDown(next, Bukkit.getPlayer(next.holding.playerId), true);
            } else if (mountDue(due)) mount(mounts.poll());
            return 1;
        }
    };

    ContentFurnitureSeats(ContentFurnitureRuntime furniture, ContentFurnitureInteractions interactions, ContentFurnitureEvents events,
                          ActiveContentRuntime content, ContentBlockBudget budget, BooleanSupplier serverThread, Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.interactions = Objects.requireNonNull(interactions, "interactions");
        this.events = Objects.requireNonNull(events, "events");
        this.content = Objects.requireNonNull(content, "content");
        this.budget = Objects.requireNonNull(budget, "budget");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
        budget.add(lane);
    }

    /** Test seam: how a player is put on a seat's entity. */
    void useMounter(Mounter mounter) { this.mounter = Objects.requireNonNull(mounter, "mounter"); }

    /** Views end before seats: a put-down (a teleport) waits while {@code ending} says one of its player's views still waits to
     * end, and a logout ends the player's views ({@code loggingOut}) before its own put-down. */
    void afterViews(Predicate<UUID> ending, Consumer<Player> loggingOut) {
        this.viewEnding = Objects.requireNonNull(ending, "ending");
        this.endViews = Objects.requireNonNull(loggingOut, "loggingOut");
    }

    /** A player {@code holding} answers for (one lying on a bed) is refused a seat. */
    void refuseWhile(Predicate<UUID> holding) { this.elsewhere = Objects.requireNonNull(holding, "holding"); }

    @Override public boolean holds(UUID playerId) { return byPlayer.containsKey(playerId); }

    /** Told once per reservation or seat that ends, with why; diagnostics and tests. */
    void onReleased(BiConsumer<UUID, Release> listener) { this.releases = Objects.requireNonNull(listener, "listener"); }

    /** The player holding (or about to mount) this seat. */
    Optional<UUID> holder(UUID instanceId, int seat) {
        Holding holding = bySeat.get(new SeatKey(instanceId, seat));
        return holding == null ? Optional.empty() : Optional.of(holding.playerId);
    }

    /** Whether the player sits (mounted, not only reserved) on a seat. */
    boolean seated(UUID playerId) {
        Holding holding = byPlayer.get(playerId);
        return holding != null && holding.seated;
    }

    int held() { return byPlayer.size(); }

    // ---- Asking for a seat.

    /** A standing admitted click whose state, after its transition, offers seats ({@link ContentFurnitureStates#admitted}):
     * {@code record} is the instance as it is now. The free seat nearest the player; told only when every seat is taken. */
    void clicked(ContentFurnitureInteractions.Admission admission, ContentFurnitureInstance record, Player player) {
        if (closed || admission.origin() == Origin.REQUEST || byPlayer.containsKey(player.getUniqueId())
            || elsewhere.test(player.getUniqueId())) return;
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || profile.seats().isEmpty()) return;
        Refusal unavailable = availability(record, player, OptionalInt.empty());
        if (unavailable == null) reserve(record, player, choose(record, profile, player, OptionalInt.empty()), admission.interactionId());
        else if (unavailable.outcome() == AbilityOutcome.DENIED) player.sendActionBar(ContentFurnitureFeedback.seatsTaken());
    }

    @Override public EffectOperation<Seated> request(Request request) {
        Objects.requireNonNull(request, "request");
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Furniture seats require the server thread");
        try {
            return requestNow(request);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture seat request failed", failure);
            return done(Seated.refused(AbilityOutcome.FAILED, "the server failed while seating the player"));
        }
    }

    /** The shared admission sequence ({@link ContentFurnitureSpotRequests}), with seats as its spots. */
    private EffectOperation<Seated> requestNow(Request request) {
        return ContentFurnitureSpotRequests.request(furniture, interactions, request.playerId(), request.instanceId(), request.item(),
            request.seat(), new ContentFurnitureSpotRequests.Spots<>() {
                @Override public Seated refused(AbilityOutcome outcome, String detail) { return Seated.refused(outcome, detail); }

                @Override public boolean closed() { return closed; }

                @Override public EffectOperation<Seated> held(Player player, ContentFurnitureInstance record) {
                    return ContentFurnitureSeats.this.held(player, record);
                }

                @Override public Refusal availability(ContentFurnitureInstance record, Player player, OptionalInt requested) {
                    return ContentFurnitureSeats.this.availability(record, player, requested);
                }

                @Override public EffectOperation<Seated> take(ContentFurnitureInstance record, Player player, OptionalInt requested,
                                                              UUID interactionId) {
                    return operation(reserve(record, player, choose(record, furniture.profileOf(record), player, requested), interactionId));
                }
            });
    }

    /** The player's reservation or seat on this instance (the same one, at most once), a refusal for one elsewhere, null for none. */
    private EffectOperation<Seated> held(Player player, ContentFurnitureInstance record) {
        if (elsewhere.test(player.getUniqueId())) return done(Seated.refused(AbilityOutcome.DENIED, "the player lies on a bed"));
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding == null) return null;
        if (!holding.instanceId.equals(record.instanceId()))
            return done(Seated.refused(AbilityOutcome.DENIED, "the player already holds another seat"));
        return operation(holding);
    }

    /** Null when the seat asked for (or, for none, some seat) is free; the reason otherwise. */
    private Refusal availability(ContentFurnitureInstance record, Player player, OptionalInt requested) {
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its Item is no longer furniture");
        // A seat is its entity's index in the group the placement spawned: a changed profile's seats are never guessed.
        if (!profile.revision().equals(record.profileRevision()))
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its profile changed since it was placed");
        if (profile.seats().isEmpty()) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no seats");
        if (!ContentFurnitureStates.allowsSeats(profile, record))
            return new Refusal(AbilityOutcome.DENIED, "the furniture's current state offers no seat");
        if (requested.isPresent() && requested.getAsInt() >= profile.seats().size())
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no seat " + requested.getAsInt());
        if (choose(record, profile, player, requested) < 0)
            return new Refusal(AbilityOutcome.DENIED, requested.isPresent() ? "that seat is taken" : "every seat is taken");
        return null;
    }

    /** The seat asked for if it is free, else the free seat nearest the player; -1 for none. */
    private int choose(ContentFurnitureInstance record, ContentFurnitureProfile profile, Player player, OptionalInt requested) {
        World world = Bukkit.getWorld(record.anchor().worldId());
        if (world == null) return -1;
        List<ContentFurnitureProfile.Seat> seats = profile.seats(record.orientation());
        Location from = player.getLocation();
        int best = -1;
        double nearest = Double.MAX_VALUE;
        for (int index = 0; index < seats.size(); index++) {
            if (requested.isPresent() && requested.getAsInt() != index || !free(world, record, profile, index)) continue;
            double distance = from.getWorld() == world ? from.distanceSquared(point(world, record, seats.get(index))) : 0;
            if (distance < nearest) {
                nearest = distance;
                best = index;
            }
        }
        return best;
    }

    /** Held by no one, its entity standing with its tag and carrying no one: a rider Content does not know of still takes it. */
    private boolean free(World world, ContentFurnitureInstance record, ContentFurnitureProfile profile, int index) {
        if (bySeat.containsKey(new SeatKey(record.instanceId(), index))) return false;
        Entity entity = seatEntity(world, record.instanceId(), furniture.seatEntity(record, profile, index));
        return entity != null && entity.getPassengers().isEmpty();
    }

    private Holding reserve(ContentFurnitureInstance record, Player player, int seat, UUID interactionId) {
        Holding holding = new Holding(player.getUniqueId(), record, seat,
            furniture.seatEntity(record, furniture.profileOf(record), seat), interactionId, content.generation(), budget.window());
        byPlayer.put(holding.playerId, holding);
        bySeat.put(new SeatKey(holding.instanceId, seat), holding);
        mounts.add(holding);
        budget.wake();
        return holding;
    }

    // ---- The mount, one budget unit.

    private void mount(Holding holding) {
        if (holding == null || closed || byPlayer.get(holding.playerId) != holding || holding.seated) return;
        Player player = Bukkit.getPlayer(holding.playerId);
        ContentFurnitureInstance record = furniture.cached(holding.instanceId);
        String stale = stale(holding, player, record);
        if (stale != null) {
            release(holding, Release.STALE, AbilityOutcome.STALE, stale);
            return;
        }
        Entity seat = seatEntity(player.getWorld(), holding.instanceId, holding.entityId);
        boolean mounted;
        mounting = holding;
        try {
            mounted = mounter.mount(seat, player);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture seat could not be mounted; its reservation is released", failure);
            release(holding, Release.FAILED, AbilityOutcome.FAILED, "the server failed while mounting the seat");
            return;
        } finally {
            mounting = null;
        }
        // A listener may have ended the reservation while the mount was decided: nothing stays on a seat no one holds.
        if (byPlayer.get(holding.playerId) != holding) {
            if (mounted) takeOff(holding, seat, player);
            return;
        }
        if (!mounted) {
            release(holding, Release.REFUSED, AbilityOutcome.DENIED, "the mount was refused");
            return;
        }
        if (!seat.getPassengers().contains(player)) {
            release(holding, Release.FAILED, AbilityOutcome.FAILED, "the mount did not hold");
            return;
        }
        holding.seated = true;
        face(player, ContentFurnitureProfile.seatYaw(record.orientation(),
            furniture.profileOf(record).seats(record.orientation()).get(holding.seat)));
        holding.completion.complete(new Seated(AbilityOutcome.APPLIED, Optional.of(holding.furniture), OptionalInt.of(holding.seat),
            Optional.of(holding.interactionId), "seated"));
        occupancy(holding, FurnitureEventsContract.Kind.SEATED, Optional.empty());
    }

    /** Null when the reservation can still be mounted: the same plan, a usable instance, the player there, the seat free. */
    private String stale(Holding holding, Player player, ContentFurnitureInstance record) {
        if (content.generation() != holding.generation) return "Content's plan changed before the mount";
        if (record == null || !furniture.usable(record.instanceId())) return "the furniture is no longer usable";
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || !profile.revision().equals(record.profileRevision())) return "the furniture's profile changed";
        if (!ContentFurnitureStates.allowsSeats(profile, record)) return "the furniture's state closed its seats";
        if (player == null || !player.isOnline() || player.isDead()) return "the player is not online";
        if (!player.getWorld().getUID().equals(holding.worldId)) return "the player is in another world";
        if (player.getGameMode() == GameMode.SPECTATOR) return "a spectator does not sit";
        if (player.isInsideVehicle()) return "the player is riding something else";
        Entity seat = seatEntity(player.getWorld(), holding.instanceId, holding.entityId);
        if (seat == null) return "the seat's entity is gone";
        if (!seat.getPassengers().isEmpty()) return "someone else sits there";
        double reach = player.getGameMode() == GameMode.CREATIVE ? ContentFurnitureInteractions.CREATIVE_REACH
            : ContentFurnitureInteractions.REACH;
        if (player.getEyeLocation().distance(seat.getLocation()) > reach) return "the seat is out of reach";
        return null;
    }

    /** The seated player looks along the seat's facing; a server that does not turn a player's view leaves it as it was. */
    private void face(Player player, float yaw) {
        try {
            player.setRotation(yaw, player.getLocation().getPitch());
        } catch (RuntimeException unsupported) {
            logger.log(Level.FINE, "A seated player's view could not be turned", unsupported);
        }
    }

    // ---- Leaving a seat.

    /** {@code MONITOR}: a dismount that stood and that Content did not start: the player stood up, the seat is free. */
    void dismounted(Entity rider, Entity from) {
        Holding holding = byPlayer.get(rider.getUniqueId());
        if (holding == null || holding == ejecting || !holding.seated || !from.getUniqueId().equals(holding.entityId)) return;
        release(holding, Release.DISMOUNTED, AbilityOutcome.STALE, "the player stood up");
    }

    /** {@code MONITOR}: a death that stood. The seat is released; its entity lets go of the player from a later tick. */
    void died(Player player) { leftLater(player, Release.DIED); }

    /** {@code MONITOR}: a teleport that stood: the player is going elsewhere, so no ejection position is chosen. */
    void teleported(Player player) { leftLater(player, Release.TELEPORTED); }

    void changedWorld(Player player) { leftBy(player, Release.CHANGED_WORLD, false); }

    /**
     * Before the server saves the player: they are taken off any furniture entity, so it is never saved as their vehicle. Their
     * views end first, with the logout as cause: a put-down's teleport would close them as the player's own close.
     */
    void quit(Player player) {
        endViews.accept(player);
        PutDown waiting = putDowns.remove(player.getUniqueId());
        if (waiting != null) putDown(waiting, player, false);
        leftBy(player, Release.LOGGED_OUT, true);
        offFurniture(player);
    }

    /**
     * Logging out or stopping: off any furniture entity by its exact tag, as at {@link #joined}, one no seat holds included: a
     * player put back on it after a refused put-down, or kept on it by a plugin that cancelled Content's dismount.
     */
    private void offFurniture(Player player) {
        Entity vehicle = player.getVehicle();
        if (vehicle == null || ContentFurnitureRuntime.tagOf(vehicle) == null) return;
        vehicle.removePassenger(player);
        if (vehicle.getPassengers().contains(player))
            logger.warning("A plugin kept a player on a furniture entity as they left; the server may save it as their vehicle");
    }

    private void leftBy(Player player, Release cause, boolean toSafety) {
        Holding holding = byPlayer.get(player.getUniqueId());
        // The event's own player: a quitting one may already be gone from the server's list.
        if (holding != null && holding != mounting) takeBack(holding, cause, toSafety, player);
    }

    private void leftLater(Player player, Release cause) {
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding != null && holding != mounting) releaseLater(holding, cause, false);
    }

    /**
     * A player who joins riding one of furniture's entities (a vehicle saved with them before a crash, restored by the server)
     * holds no seat: Content takes its entity back. Nothing is restored as occupied.
     */
    void joined(Player player) {
        Entity vehicle = player.getVehicle();
        if (vehicle == null || ContentFurnitureRuntime.tagOf(vehicle) == null) return;
        Holding holding = byPlayer.get(player.getUniqueId());
        if (holding != null && holding.seated && vehicle.getUniqueId().equals(holding.entityId)) return;
        vehicle.removePassenger(player);
    }

    /** {@code HIGHEST}: a mount onto one of furniture's entities is refused unless it is the seat mount Content is making now. */
    boolean refusesMount(Entity rider, Entity mount) {
        if (ContentFurnitureRuntime.tagOf(mount) == null) return false;
        Holding now = mounting;
        return now == null || !rider.getUniqueId().equals(now.playerId) || !mount.getUniqueId().equals(now.entityId);
    }

    /** The instance stopped being usable: its seats are released, their players put down at a safe cell where one exists (from a
     * later tick for an unload, which Paper reports inside its event). */
    @Override public void closed(ContentFurnitureInstance instance, ContentFurnitureRuntime.Closure closure) {
        Release cause = switch (closure) {
            case UNLOADED -> Release.UNLOADED;
            case CONFLICTED -> Release.CONFLICTED;
            case REMOVED -> Release.REMOVED;
            case STOPPED -> Release.STOPPED;
        };
        for (Holding holding : holdings(instance.instanceId())) {
            if (cause == Release.UNLOADED) releaseLater(holding, cause, true);
            else takeBack(holding, cause, true);
        }
    }

    /** The instance entered a state that switches its seats off (a click's commit, or a write taken back): each is released now,
     * its player put down at a safe cell, if one exists, from a later tick. */
    @Override public void closedByState(ContentFurnitureInstance instance) {
        for (Holding holding : holdings(instance.instanceId())) releaseLater(holding, Release.STATE, true);
    }

    /** Compared and usable again after a load: no one holds its seats yet, so a rider found on any of its entities is put down. */
    void resumed(ContentFurnitureInstance record) {
        World world = Bukkit.getWorld(record.anchor().worldId());
        if (world == null) return;
        for (UUID entityId : record.entities()) {
            Entity entity = seatEntity(world, record.instanceId(), entityId);
            if (entity == null) continue;
            for (Entity rider : List.copyOf(entity.getPassengers())) {
                Holding holding = byPlayer.get(rider.getUniqueId());
                if (holding != null && holding.seated && entityId.equals(holding.entityId)) continue;
                logger.info("A rider nobody holds a seat for was found on the furniture at " + ContentFurnitureRuntime.describe(record.anchor())
                    + "; it is taken off (occupancy is never restored)");
                entity.removePassenger(rider);
            }
        }
    }

    /** A new plan: a seat whose Item is no longer furniture, or whose profile changed, is released; a reservation made under an
     * earlier plan ends before its mount. */
    @Override public void afterPublication() {
        var generation = content.generation();
        for (Holding holding : List.copyOf(byPlayer.values())) {
            ContentFurnitureInstance record = furniture.cached(holding.instanceId);
            ContentFurnitureProfile profile = record == null ? null : furniture.profileOf(record);
            if (profile == null || !profile.revision().equals(record.profileRevision())) takeBack(holding, Release.RETIRED, true);
            else if (!holding.seated && holding.generation != generation)
                release(holding, Release.STALE, AbilityOutcome.STALE, "Content's plan changed before the mount");
        }
    }

    /**
     * Before a removal changes the world: every player seated on the instance, and every one a state change released whose put-down
     * has not run yet, is put down at a validated safe cell near their seat. False, with nothing changed, when one of them has none.
     * False too when a plugin keeps a player on the seat or refuses their put-down; the players handled before that one stay released
     * and put down. Reservations not mounted yet end.
     */
    @Override public boolean vacate(ContentFurnitureInstance record) {
        List<Holding> held = holdings(record.instanceId());
        List<PutDown> waiting = new ArrayList<>();
        for (PutDown putDown : putDowns.values()) {
            Player player = Bukkit.getPlayer(putDown.holding.playerId);
            if (putDown.toSafety && putDown.holding.instanceId.equals(record.instanceId()) && player != null
                && ridden(putDown.holding, player) != null) waiting.add(putDown);
        }
        Map<Holding, Location> exits = new HashMap<>();
        for (Holding holding : held) {
            Player player = Bukkit.getPlayer(holding.playerId);
            if (!holding.seated || player == null) continue;
            Location exit = exit(holding, record);
            if (exit == null) return false;
            exits.put(holding, exit);
        }
        for (PutDown putDown : waiting) {
            Location exit = exit(putDown.holding, record);
            if (exit == null) return false;
            exits.put(putDown.holding, exit);
        }
        for (Holding holding : held) {
            release(holding, Release.REMOVED, AbilityOutcome.STALE, "the furniture was removed");
            if (holding.seated && !eject(holding, Bukkit.getPlayer(holding.playerId), exits.get(holding), true)) return false;
        }
        for (PutDown putDown : waiting) {
            putDowns.remove(putDown.holding.playerId, putDown);
            if (!eject(putDown.holding, Bukkit.getPlayer(putDown.holding.playerId), exits.get(putDown.holding), true)) return false;
        }
        return true;
    }

    private void takeBack(Holding holding, Release cause, boolean toSafety) {
        takeBack(holding, cause, toSafety, Bukkit.getPlayer(holding.playerId));
    }

    /** Releases the seat, then takes its entity back from the player; {@code toSafety} puts them down at a safe cell if one exists. */
    private void takeBack(Holding holding, Release cause, boolean toSafety, Player player) {
        ContentFurnitureInstance record = furniture.cached(holding.instanceId);
        Location exit = toSafety && holding.seated && player != null && record != null ? exit(holding, record) : null;
        release(holding, cause);
        // Logging out or stopping, the player must leave the entity so it is never saved as their vehicle.
        if (holding.seated) eject(holding, player, exit, cause != Release.STOPPED && cause != Release.LOGGED_OUT);
    }

    /** Released now, inside the event that ended it; the player is taken off its entity by a later {@code SEATS} unit. */
    private void releaseLater(Holding holding, Release cause, boolean toSafety) {
        ContentFurnitureInstance record = furniture.cached(holding.instanceId);
        release(holding, cause);
        if (!holding.seated) return;
        putDowns.put(holding.playerId, new PutDown(holding, record, toSafety, budget.window()));
        budget.wake();
    }

    /** One put-down: nothing when the player already left the entity (Paper's own dismount on a teleport, a death, a logout). */
    private void putDown(PutDown putDown, Player player, boolean remount) {
        Holding holding = putDown.holding;
        if (player == null || ridden(holding, player) == null) return;
        Location exit = putDown.toSafety && putDown.record != null ? exit(holding, putDown.record) : null;
        eject(holding, player, exit, remount);
    }

    /**
     * Off the seat's entity, then to {@code exit} when one was found; false, logged, when the player is still on it. A plugin
     * refusing that teleport would leave the player where the server's dismount put them, inside the furniture: {@code remount} puts
     * them back on the seat instead, as a refused dismount leaves them. Either way they hold no seat ({@link #offFurniture}).
     */
    private boolean eject(Holding holding, Player player, Location exit, boolean remount) {
        if (player == null) return true;
        Entity seat = ridden(holding, player);
        if (seat != null) {
            takeOff(holding, seat, player);
            if (seat.getPassengers().contains(player)) {
                logger.warning("A plugin kept a player on a released furniture seat; the seat stays taken until they leave it");
                return false;
            }
        }
        if (exit == null || !player.isOnline() || player.isDead()
            || player.teleport(exit, PlayerTeleportEvent.TeleportCause.PLUGIN)) return true;
        if (seat == null) return true;
        if (remount) {
            mounting = holding;
            try {
                seat.addPassenger(player);
            } finally {
                mounting = null;
            }
            if (seat.getPassengers().contains(player)) {
                logger.warning("A plugin refused to put a player down from a furniture seat; they are back on the seat they left");
                return false;
            }
        }
        logger.warning("A plugin refused to put a player down from a furniture seat" + (remount ? " and to put them back on it" : "")
            + "; they stay where the server's dismount put them");
        return true;
    }

    /** The holding's seat entity while the player rides it; null otherwise. */
    private static Entity ridden(Holding holding, Player player) {
        World world = Bukkit.getWorld(holding.worldId);
        Entity seat = world == null ? null : world.getEntity(holding.entityId);
        return seat != null && seat.getPassengers().contains(player) ? seat : null;
    }

    private void takeOff(Holding holding, Entity seat, Player player) {
        ejecting = holding;
        try {
            seat.removePassenger(player);
        } finally {
            ejecting = null;
        }
    }

    private void release(Holding holding, Release cause) {
        release(holding, cause, cause == Release.STOPPED ? AbilityOutcome.CANCELLED : AbilityOutcome.STALE, "the seat was released: "
            + cause.name().toLowerCase(java.util.Locale.ROOT).replace('_', ' '));
    }

    private void release(Holding holding, Release cause, AbilityOutcome outcome, String detail) {
        if (byPlayer.get(holding.playerId) != holding) return;
        byPlayer.remove(holding.playerId);
        bySeat.remove(new SeatKey(holding.instanceId, holding.seat), holding);
        if (!holding.completion.isDone()) holding.completion.complete(Seated.refused(outcome, detail));
        try {
            releases.accept(holding.playerId, cause);
        } catch (RuntimeException ignored) {
            // A diagnostic observer cannot change a release.
        }
        if (holding.seated) occupancy(holding, FurnitureEventsContract.Kind.STOOD_UP, Optional.of(reason(cause)));
    }

    /** The seat's occurrence, naming the instance as it is now, or as it was reserved when it is gone. */
    private void occupancy(Holding holding, FurnitureEventsContract.Kind kind, Optional<FurnitureEventsContract.Release> reason) {
        ContentFurnitureInstance record = furniture.cached(holding.instanceId);
        events.occupancy(kind, record == null ? holding.furniture : ContentFurnitureEvents.reference(record), holding.playerId,
            new FurnitureEventsContract.Occupancy(holding.interactionId, holding.seat, reason));
    }

    /**
     * Why a seated player stood up, as Extensions are told. A state switching the seats off closes them as a removal would. Only
     * a seated player stands up, so a refused, failed or stale mount never reaches here; a stop does, after its subscriptions
     * closed, and is delivered to no one.
     */
    private static FurnitureEventsContract.Release reason(Release cause) {
        return switch (cause) {
            case DISMOUNTED -> FurnitureEventsContract.Release.LEFT;
            case DIED -> FurnitureEventsContract.Release.DIED;
            case TELEPORTED, CHANGED_WORLD -> FurnitureEventsContract.Release.MOVED;
            case LOGGED_OUT -> FurnitureEventsContract.Release.QUIT;
            case REMOVED, UNLOADED, CONFLICTED, RETIRED, STATE, STOPPED, REFUSED, FAILED, STALE ->
                FurnitureEventsContract.Release.FURNITURE_GONE;
        };
    }

    // ---- A safe place to put a player down.

    /** A validated safe cell near the seat ({@link ContentFurnitureExits}): the cell in front of the seat first; null when none is. */
    private Location exit(Holding holding, ContentFurnitureInstance record) {
        World world = Bukkit.getWorld(holding.worldId);
        if (world == null) return null;
        Entity entity = world.getEntity(holding.entityId);
        ContentFurnitureProfile profile = furniture.profileOf(record);
        Location seat = entity != null && entity.isValid() ? entity.getLocation()
            : profile != null && holding.seat < profile.seats().size()
            ? point(world, record, profile.seats(record.orientation()).get(holding.seat))
            : new Location(world, record.anchor().x() + 0.5, record.anchor().y(), record.anchor().z() + 0.5);
        float yaw = profile != null && holding.seat < profile.seats().size()
            ? ContentFurnitureProfile.seatYaw(record.orientation(), profile.seats(record.orientation()).get(holding.seat)) : seat.getYaw();
        return ContentFurnitureExits.near(furniture, record, seat, yaw);
    }

    // ---- Helpers.

    /** A seat's point: its offset from the anchor's bottom centre, facing the seat's way. */
    private static Location point(World world, ContentFurnitureInstance record, ContentFurnitureProfile.Seat seat) {
        BlockPosition anchor = record.anchor();
        return new Location(world, anchor.x() + 0.5 + seat.x(), anchor.y() + seat.y(), anchor.z() + 0.5 + seat.z(),
            ContentFurnitureProfile.seatYaw(record.orientation(), seat), 0f);
    }

    /** The owned entity by exact UUID and the instance's tag, standing; null otherwise. */
    private static Entity seatEntity(World world, UUID instanceId, UUID entityId) {
        if (world == null || entityId == null) return null;
        Entity entity = world.getEntity(entityId);
        return entity != null && entity.isValid() && instanceId.toString().equals(ContentFurnitureRuntime.tagOf(entity)) ? entity : null;
    }

    private boolean mountDue(long due) { return !mounts.isEmpty() && mounts.peek().window < due; }

    /** The first put-down queued before this tick whose player has no view still waiting to end; null for none. */
    private PutDown putDown(long due) {
        for (PutDown putDown : putDowns.values()) {
            if (putDown.window < due && !viewEnding.test(putDown.holding.playerId)) return putDown;
        }
        return null;
    }

    private List<Holding> holdings(UUID instanceId) {
        List<Holding> found = new ArrayList<>();
        for (Holding holding : byPlayer.values()) if (holding.instanceId.equals(instanceId)) found.add(holding);
        return found;
    }

    private static EffectOperation<Seated> done(Seated seated) { return ContentFurnitureSpotRequests.done(seated); }

    private static EffectOperation<Seated> operation(Holding holding) {
        return new EffectOperation<>(UUID.randomUUID(), holding.completion);
    }

    /** Stops: pending reservations are cancelled, every seated player is put down and every player is taken off furniture, so no
     * furniture entity is saved with a player. */
    @Override public void close() {
        if (closed) return;
        for (PutDown putDown : List.copyOf(putDowns.values())) putDown(putDown, Bukkit.getPlayer(putDown.holding.playerId), false);
        putDowns.clear();
        for (Holding holding : List.copyOf(byPlayer.values())) takeBack(holding, Release.STOPPED, true);
        for (Player player : List.copyOf(Bukkit.getOnlinePlayers())) offFurniture(player);
        closed = true;
        mounts.clear();
    }
}
