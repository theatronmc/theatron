package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;

import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Committed furniture actions, observed per Custom Item. Subscribe, close and delivery happen on the server thread; the returned
 * registration belongs to whoever subscribed (an Extension execution's lifecycle owns it). Each occurrence is delivered once per
 * committed action, never for a protection preflight, a refused action or an action whose Content generation was replaced before
 * it committed, and only while the active plan still has the Item as furniture:
 *
 * <ul>
 *   <li>{@code PLACED}: a placement committed (its preflight accepted, the group spawned, the record committed, one Item
 *       consumed).</li>
 *   <li>{@code REMOVED}: a player's removal committed (its preflights accepted, the group and blocking cells gone), including
 *       the closing of a conflicted instance.</li>
 *   <li>{@code INTERACTED}: an interaction admitted: reach, access and protection passed for a usable instance. A click is the
 *       use button (the attack button asks for a removal and is never an interaction); Paper's main- and off-hand events for one
 *       click, and any repeat by the same player on the same instance within the tick, are one interaction.</li>
 *   <li>{@code STATE_CHANGED}: an instance's state changed: a player's admitted click took its profile's transition out of the
 *       state it was in, and the new state and its revision are durable in Content's local journal. The reference carries the
 *       new revision.</li>
 *   <li>{@code SEATED} / {@code STOOD_UP}: a player's mount on one of the instance's seats held; that player left the seat.</li>
 *   <li>{@code BED_ENTERED} / {@code BED_LEFT}: a player lay down on one of the instance's beds; that player got up.</li>
 * </ul>
 *
 * <p>The four occupancy kinds carry their {@link Occupancy}: the interaction that asked for the spot and its index, and, on
 * leaving, why. Every {@code SEATED} or {@code BED_ENTERED} is followed by exactly one {@code STOOD_UP} or {@code BED_LEFT} for
 * the same interaction while Content runs; Content stopping closes the subscriptions instead.
 *
 * <p>Kinds are additive: a later version adds a kind (and its own optional detail) without changing an existing occurrence;
 * 1.1.0 added {@code STATE_CHANGED} with its {@link StateChange}; 1.2.0 added the state an interaction found
 * ({@link Interaction#state}); 1.3.0 added the occupancy kinds with their {@link Occupancy}.
 */
public interface FurnitureEventsContract {
    String VERSION = "1.3.0";
    Capability<FurnitureEventsContract> CAPABILITY = new Capability<>("theatron:furniture-events", FurnitureEventsContract.class);
    /** A furniture state's key, as its profile declares it: a bounded namespaced key. */
    Pattern STATE_KEY = Pattern.compile("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}");

    Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener);

    enum Kind {
        PLACED, REMOVED, INTERACTED, STATE_CHANGED, SEATED, STOOD_UP, BED_ENTERED, BED_LEFT;

        /** A player took a seat or a bed, or left one. */
        public boolean occupancy() { return this == SEATED || this == STOOD_UP || this == BED_ENTERED || this == BED_LEFT; }

        /** A player left a seat or a bed: the occupancy that says why. */
        public boolean leaving() { return this == STOOD_UP || this == BED_LEFT; }
    }
    enum Hand { MAIN, OFF }
    /** What the player used: an owned hitbox, an owned barrier cell, or an Extension's admitted request. */
    enum Origin { HITBOX, BARRIER, REQUEST }

    /** One admitted interaction: its id (the session later seats and storage attach to), where it came from, the hand (main for a
     * request), whether the player was sneaking, and the state key the instance was in when it was admitted, before any
     * transition the click takes (the reference's revision is that state's); empty for furniture without states. */
    record Interaction(UUID interactionId, Origin origin, Hand hand, boolean sneaking, Optional<String> state) {
        public Interaction {
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(origin, "origin");
            Objects.requireNonNull(hand, "hand");
            Objects.requireNonNull(state, "state");
            if (state.isPresent() && !STATE_KEY.matcher(state.get()).matches())
                throw new IllegalArgumentException("An interaction's state is a state key");
        }

        /** An interaction with no state: the shape 1.1.0 had. */
        public Interaction(UUID interactionId, Origin origin, Hand hand, boolean sneaking) {
            this(interactionId, origin, hand, sneaking, Optional.empty());
        }
    }

    /** A committed state change: the interaction that asked for it (the id its click's admission carries) and the state keys it
     * left and entered. */
    record StateChange(UUID interactionId, String from, String to) {
        public StateChange {
            Objects.requireNonNull(interactionId, "interactionId");
            if (from == null || !STATE_KEY.matcher(from).matches() || to == null || !STATE_KEY.matcher(to).matches())
                throw new IllegalArgumentException("A state change names two state keys");
            if (from.equals(to)) throw new IllegalArgumentException("A state change enters another state");
        }
    }

    /** Why a player left a seat or a bed. */
    enum Release {
        /** Dismounted from a seat, or chose "Leave Bed". */
        LEFT,
        /** Took damage while lying on a bed. */
        DAMAGED,
        DIED,
        /** Teleported or changed world. */
        MOVED,
        QUIT,
        /** The instance was removed, unloaded, conflicted or closed, or republished without that spot. */
        FURNITURE_GONE,
        /** The night was skipped: every sleeper wakes. */
        MORNING
    }

    /** A seat or a bed taken or left: the interaction that asked for it (the id its admission carries), the seat or bed index
     * ({@code spot}), and, exactly on leaving, why. */
    record Occupancy(UUID interactionId, int spot, Optional<Release> reason) {
        public Occupancy {
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(reason, "reason");
            if (spot < 0 || spot >= FurnitureSeatContract.MAX_SEATS)
                throw new IllegalArgumentException("A spot is a seat or bed index, 0 to " + (FurnitureSeatContract.MAX_SEATS - 1));
        }
    }

    /** {@code playerId} is present on every kind but REMOVED, where it may be; {@code interaction} exactly on INTERACTED;
     * {@code stateChange} exactly on STATE_CHANGED; {@code occupancy} exactly on SEATED, STOOD_UP, BED_ENTERED and BED_LEFT, its
     * reason exactly on STOOD_UP and BED_LEFT. */
    record Occurrence(Kind kind, FurnitureReference furniture, Optional<UUID> playerId, Optional<Interaction> interaction,
                      Optional<StateChange> stateChange, Optional<Occupancy> occupancy) {
        public Occurrence {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(furniture, "furniture");
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(interaction, "interaction");
            Objects.requireNonNull(stateChange, "stateChange");
            Objects.requireNonNull(occupancy, "occupancy");
            if ((kind == Kind.INTERACTED) != interaction.isPresent())
                throw new IllegalArgumentException("Exactly interactions carry their interaction");
            if ((kind == Kind.STATE_CHANGED) != stateChange.isPresent())
                throw new IllegalArgumentException("Exactly state changes carry their state change");
            if (kind.occupancy() != occupancy.isPresent())
                throw new IllegalArgumentException("Exactly seats and beds taken or left carry their occupancy");
            if (occupancy.isPresent() && kind.leaving() != occupancy.get().reason().isPresent())
                throw new IllegalArgumentException("Exactly a seat or bed left says why");
            if (occupancy.isPresent() && (kind == Kind.BED_ENTERED || kind == Kind.BED_LEFT)
                && occupancy.get().spot() >= FurnitureBedContract.MAX_BEDS)
                throw new IllegalArgumentException("A bed index is 0 to " + (FurnitureBedContract.MAX_BEDS - 1));
            if (kind != Kind.REMOVED && playerId.isEmpty())
                throw new IllegalArgumentException("Placements, interactions, state changes and occupancy are a player's");
        }

        /** An occurrence without occupancy: every kind 1.2.0 had. */
        public Occurrence(Kind kind, FurnitureReference furniture, Optional<UUID> playerId, Optional<Interaction> interaction,
                          Optional<StateChange> stateChange) {
            this(kind, furniture, playerId, interaction, stateChange, Optional.empty());
        }

        /** An occurrence without a state change: every kind 1.0.0 had. */
        public Occurrence(Kind kind, FurnitureReference furniture, Optional<UUID> playerId, Optional<Interaction> interaction) {
            this(kind, furniture, playerId, interaction, Optional.empty());
        }
    }
}
