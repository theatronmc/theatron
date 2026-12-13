package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureEventsContract.StateChange;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.logging.Logger;

/**
 * Furniture states, their click transitions, and the one hook every admitted click goes through ({@link #admitted}). Server thread;
 * module-scoped with {@link ContentFurnitureRuntime}. {@code STATE_CHANGED} is delivered only once the new state's snapshot is
 * durable. A state switches interaction, seats and storage; one the profile no longer declares switches them off. Beds follow the
 * seats gate: a profile has no state switch for beds, so a state that switches seats off switches beds off too.
 */
final class ContentFurnitureStates implements AutoCloseable {

    enum Use { STORAGE, SEAT }

    /** What a click's transition led to; diagnostics and tests. {@code NONE}: no transition leaves the state. */
    enum Outcome { CHANGED, STALE, BUSY, DENIED, UNAVAILABLE, NONE, REVERTED }

    private record Change(ContentFurnitureInstance before, ContentFurnitureInstance after, UUID playerId, UUID interactionId,
                          String from, String to, ActiveContentRuntime.Generation generation) {}

    private final ContentFurnitureRuntime furniture;
    private final ContentFurnitureEvents events;
    private final ContentFurnitureSeats seats;
    private final ContentFurnitureBeds beds;
    private final ContentFurnitureStorage storage;
    private final ActiveContentRuntime content;
    private final Logger logger;
    private final Map<UUID, Change> pending = new HashMap<>();
    private BiConsumer<UUID, Outcome> outcomes = (instance, outcome) -> {};
    private boolean closed;

    ContentFurnitureStates(ContentFurnitureRuntime furniture, ContentFurnitureEvents events, ContentFurnitureSeats seats,
                           ContentFurnitureBeds beds, ContentFurnitureStorage storage, ActiveContentRuntime content, Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.events = Objects.requireNonNull(events, "events");
        this.seats = Objects.requireNonNull(seats, "seats");
        this.beds = Objects.requireNonNull(beds, "beds");
        this.storage = Objects.requireNonNull(storage, "storage");
        this.content = Objects.requireNonNull(content, "content");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    /** Steps 2 and 3 of {@link #admitted} for the state {@code record} is in; each then offers only what the profile has. */
    static Set<Use> uses(ContentFurnitureProfile profile, ContentFurnitureInstance record, boolean sneaking) {
        Set<Use> uses = EnumSet.noneOf(Use.class);
        if (allowsStorage(profile, record)) uses.add(Use.STORAGE);
        if (!sneaking && allowsSeats(profile, record)) uses.add(Use.SEAT);
        return uses;
    }

    /** Its recorded state, else the initial one; undeclared when the profile no longer names it; null without states. */
    static ContentFurnitureProfile.State current(ContentFurnitureProfile profile, ContentFurnitureInstance record) {
        if (profile == null || profile.states().isEmpty()) return null;
        ContentFurnitureProfile.States states = profile.states().get();
        String key = record.state().orElse(states.initial());
        return states.state(key).orElseGet(() -> ContentFurnitureProfile.State.undeclared(key));
    }

    static boolean allowsInteraction(ContentFurnitureProfile profile, ContentFurnitureInstance record) {
        ContentFurnitureProfile.State state = current(profile, record);
        return state == null || state.interaction();
    }

    static boolean allowsSeats(ContentFurnitureProfile profile, ContentFurnitureInstance record) {
        ContentFurnitureProfile.State state = current(profile, record);
        return state == null || state.seats();
    }

    static boolean allowsStorage(ContentFurnitureProfile profile, ContentFurnitureInstance record) {
        ContentFurnitureProfile.State state = current(profile, record);
        return state == null || state.storage();
    }

    void onOutcome(BiConsumer<UUID, Outcome> listener) { this.outcomes = Objects.requireNonNull(listener, "listener"); }

    boolean changing(UUID instanceId) { return pending.containsKey(instanceId); }

    /**
     * The click rule. An admitted click (never a request) does, in order: (1) the transition leaving the current state; (2) the
     * storage, if the state it is now in allows storage; (3) standing only, if that state allows seats, the nearest free bed, else
     * (no beds, or none to be had with seats to fall back on) the nearest free seat. (2) and
     * (3) read the new state before it is durable; a failed write takes it back with what it opened. A refused transition leaves the
     * state, which (2) and (3) follow; a stale click does nothing.
     */
    void admitted(ContentFurnitureInteractions.Admission admission) {
        if (closed || admission.origin() == Origin.REQUEST) return;
        ContentFurnitureInstance record = admission.instance();
        UUID id = record.instanceId();
        ContentFurnitureProfile profile = furniture.profileOf(record);
        Player player = Bukkit.getPlayer(admission.playerId());
        if (profile == null || player == null) return;
        if (profile.states().isPresent()) {
            Outcome outcome = change(record, profile, player, admission.interactionId());
            report(id, outcome);
            if (outcome == Outcome.STALE) return;
        } else if (furniture.cached(id) != record) return;
        ContentFurnitureInstance now = furniture.cached(id);
        if (now == null || !furniture.usable(id)) return;
        Set<Use> uses = uses(profile, now, admission.sneaking());
        if (uses.contains(Use.STORAGE)) storage.clicked(admission, now, player);
        if (uses.contains(Use.SEAT) && !beds.clicked(admission, now, player)) seats.clicked(admission, now, player);
    }

    private Outcome change(ContentFurnitureInstance record, ContentFurnitureProfile profile, Player player, UUID interactionId) {
        UUID id = record.instanceId();
        // Decided against a record the instance no longer has (another change, a removal, an unload): nothing.
        if (furniture.cached(id) != record || !furniture.usable(id)) return Outcome.STALE;
        if (pending.containsKey(id)) return Outcome.BUSY;
        ContentFurnitureProfile.States states = profile.states().orElseThrow();
        ContentFurnitureProfile.State from = current(profile, record);
        ContentFurnitureProfile.Transition transition = states.leaving(from.key()).orElse(null);
        if (transition == null) return Outcome.NONE;
        if (transition.permission().isPresent() && !player.hasPermission(transition.permission().get())) {
            player.sendActionBar(ContentFurnitureFeedback.stateRefused());
            return Outcome.DENIED;
        }
        ContentFurnitureInstance after = record.changed(transition.to());
        Change change = new Change(record, after, player.getUniqueId(), interactionId, from.key(), transition.to(),
            content.generation());
        if (!furniture.changeState(record, after, error -> landed(change, error))) {
            player.sendActionBar(ContentFurnitureFeedback.stateUnsaved());
            return Outcome.UNAVAILABLE;
        }
        pending.put(id, change);
        // Inside the click's MONITOR pass: released in memory now; the view closes and the sitter is put down on later ticks.
        ContentFurnitureProfile.State to = states.state(transition.to()).orElseThrow();
        if (!to.storage()) storage.closedByState(after);
        if (!to.seats()) {
            seats.closedByState(after);
            beds.closedByState(after);
        }
        return Outcome.CHANGED;
    }

    /** Its snapshot landed, or spent its attempts: delivered once durable, taken back otherwise. */
    private void landed(Change change, Throwable error) {
        UUID id = change.after().instanceId();
        pending.remove(id, change);
        if (closed) return;
        if (error != null) {
            // Taken back: whatever the click opened under the new state that the old one closes is closed again, saved.
            if (furniture.revertState(change.after(), change.before())) {
                ContentFurnitureProfile profile = furniture.profileOf(change.before());
                if (!allowsStorage(profile, change.before())) storage.closedByState(change.before());
                if (!allowsSeats(profile, change.before())) {
                    seats.closedByState(change.before());
                    beds.closedByState(change.before());
                }
            }
            logger.warning("A furniture state change at " + ContentFurnitureRuntime.describe(change.after().anchor()) + " ("
                + change.from() + " to " + change.to() + ") could not be saved and was taken back; nothing was reported");
            Player player = Bukkit.getPlayer(change.playerId());
            if (player != null && player.isOnline()) player.sendActionBar(ContentFurnitureFeedback.stateUnsaved());
            report(id, Outcome.REVERTED);
            return;
        }
        events.stateChanged(change.after(), change.playerId(), new StateChange(change.interactionId(), change.from(), change.to()),
            change.generation());
    }

    private void report(UUID instanceId, Outcome outcome) {
        try {
            outcomes.accept(instanceId, outcome);
        } catch (RuntimeException ignored) {
            // A diagnostic observer cannot change an outcome.
        }
    }

    /** Stops: changes still reaching disk land with the journal's drain, but none is reported any more. */
    @Override public void close() {
        closed = true;
        pending.clear();
    }
}
