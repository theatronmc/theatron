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
 * Committed custom block actions, observed per Custom Item. Subscribe, close and delivery happen on the server thread; the
 * returned registration belongs to whoever subscribed (an Extension execution's lifecycle owns it). Each occurrence is delivered
 * once per committed action, never for a preflight, a denied or refused action or an action whose Content generation was
 * replaced before it committed, and only while the active plan still places the Item as a block:
 *
 * <ul>
 *   <li>{@code PLACE}: a placement committed (its real {@code BlockPlaceEvent} accepted, the item consumed).</li>
 *   <li>{@code BREAK}: an instance's removal committed: a player's break once the cell is seen changed, with the player; a
 *       block whose support went, without one.</li>
 *   <li>{@code INTERACT}: a click on a committed instance that protection allowed, once per interaction binding of the
 *       Item's profile it matches (click and sneaking), with the hand, click, sneaking state and binding id.</li>
 *   <li>{@code STATE_CHANGED} (1.1.0): an instance's state change committed, after protection allowed it and the world
 *       changed: the reference carries the new state revision, {@link StateChange} the previous and current state ids and the
 *       interaction binding that asked for it (none when an Extension's {@code theatron:custom-block-states} request did), and
 *       the player on whose behalf it changed.</li>
 * </ul>
 *
 * <p>1.1.0 is additive: every existing occurrence keeps its shape and its four-value constructor.
 */
public interface CustomBlockEventsContract {
    String VERSION = "1.1.0";
    Capability<CustomBlockEventsContract> CAPABILITY =
        new Capability<>("theatron:custom-block-events", CustomBlockEventsContract.class);
    /** A profile interaction binding's id: the same spelling as an Item interaction binding's. */
    Pattern BINDING_ID = Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}");
    /** A profile state's id. */
    Pattern STATE_ID = Pattern.compile("[a-z0-9][a-z0-9_.-]{0,31}");

    Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener);

    enum Kind { PLACE, BREAK, INTERACT, STATE_CHANGED }
    enum Hand { MAIN, OFF }
    enum Click { LEFT, RIGHT }

    /** The click and the profile binding it matched; {@code sneaking} is the player's state at the click. */
    record Interaction(Hand hand, Click click, boolean sneaking, String bindingId) {
        public Interaction {
            Objects.requireNonNull(hand, "hand");
            Objects.requireNonNull(click, "click");
            if (bindingId == null || !BINDING_ID.matcher(bindingId).matches())
                throw new IllegalArgumentException("A bounded interaction binding id is required");
        }
    }

    /** A committed state change: the state the instance left, the one it is in now, and the interaction binding whose
     * transition asked for it (empty for an Extension's request). */
    record StateChange(String previous, String current, Optional<String> bindingId) {
        public StateChange {
            if (previous == null || !STATE_ID.matcher(previous).matches()) throw new IllegalArgumentException("A previous state id is required");
            if (current == null || !STATE_ID.matcher(current).matches()) throw new IllegalArgumentException("A current state id is required");
            Objects.requireNonNull(bindingId, "bindingId");
            if (bindingId.isPresent() && !BINDING_ID.matcher(bindingId.get()).matches())
                throw new IllegalArgumentException("A bounded interaction binding id is required");
        }
    }

    /**
     * {@code playerId} is present on every PLACE, INTERACT and STATE_CHANGED, and on a BREAK a player made.
     * {@code interaction} is present exactly on INTERACT, {@code stateChange} exactly on STATE_CHANGED.
     */
    record Occurrence(Kind kind, CustomBlockReference block, Optional<UUID> playerId, Optional<Interaction> interaction,
                      Optional<StateChange> stateChange) {
        public Occurrence {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(block, "block");
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(interaction, "interaction");
            Objects.requireNonNull(stateChange, "stateChange");
            if ((kind == Kind.INTERACT) != interaction.isPresent())
                throw new IllegalArgumentException("Exactly interactions carry their binding");
            if ((kind == Kind.STATE_CHANGED) != stateChange.isPresent())
                throw new IllegalArgumentException("Exactly state changes carry their states");
            if (kind != Kind.BREAK && playerId.isEmpty())
                throw new IllegalArgumentException("Placements, interactions and state changes are a player's");
        }

        /** Every 1.0.0 occurrence: no state change. */
        public Occurrence(Kind kind, CustomBlockReference block, Optional<UUID> playerId, Optional<Interaction> interaction) {
            this(kind, block, playerId, interaction, Optional.empty());
        }
    }
}
