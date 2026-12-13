package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;

import java.util.EnumSet;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Change a placed custom block's state, on a player's behalf, at most once per request. States are the Item's block profile's
 * own (at most 16, one initial): each names explicit native state overrides and an optional light. A request names the instance
 * by its root cell and Item, the state revision the caller last saw, and either the state to {@code SET} or the two states to
 * {@code TOGGLE} between.
 *
 * <p>Nothing is changed inside the call: the change is recorded as pending in Content's local journal and commits on a later
 * tick, once that is durable, after everything is checked again and protection is asked first (an
 * {@code EntityChangeBlockEvent} for the block's new state, as the player). Then the block's native state and its light
 * change, the state revision increments by one, and {@code theatron:custom-block-events} delivers one {@code STATE_CHANGED}.
 * The completion reports the shared outcome vocabulary; every refusal changes nothing.
 */
public interface CustomBlockStateContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<CustomBlockStateContract> CAPABILITY =
        new Capability<>("theatron:custom-block-states", CustomBlockStateContract.class);
    /** States per profile. */
    int MAX_STATES = 16;

    /** {@code SET} one state; {@code TOGGLE} from either of two states to the other. */
    enum Mode { SET, TOGGLE }

    /**
     * {@code other} is present exactly for {@code TOGGLE}, and differs from {@code state}. {@code expectedRevision} is the
     * state revision the caller saw (a reference's, or a {@code STATE_CHANGED} occurrence's): any other revision is stale.
     */
    record Request(UUID playerId, BlockPosition root, RuntimeResourceReference item, long expectedRevision, Mode mode,
                   String state, Optional<String> other) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(root, "root");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(mode, "mode");
            Objects.requireNonNull(other, "other");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (expectedRevision < 0) throw new IllegalArgumentException("A state revision is never negative");
            if (state == null || !CustomBlockEventsContract.STATE_ID.matcher(state).matches())
                throw new IllegalArgumentException("A state id is required");
            if ((mode == Mode.TOGGLE) != other.isPresent())
                throw new IllegalArgumentException("Exactly a toggle names a second state");
            if (other.isPresent() && (!CustomBlockEventsContract.STATE_ID.matcher(other.get()).matches() || other.get().equals(state)))
                throw new IllegalArgumentException("A toggle names two different states");
        }

        public static Request set(UUID playerId, BlockPosition root, RuntimeResourceReference item, long expectedRevision, String state) {
            return new Request(playerId, root, item, expectedRevision, Mode.SET, state, Optional.empty());
        }

        public static Request toggle(UUID playerId, BlockPosition root, RuntimeResourceReference item, long expectedRevision,
                                     String state, String other) {
            return new Request(playerId, root, item, expectedRevision, Mode.TOGGLE, state, Optional.of(other));
        }
    }

    /**
     * APPLIED carries the block with its new state revision and the state it is in now. NO_ELIGIBLE_TARGET: no governed
     * instance of that Item has that root (none, pending, being broken or changed, retired, replaced, not loaded), its
     * profile declares no such state, it is already in the state to set, or a toggle's instance is in neither state. STALE:
     * the revision is not the one expected, or the player, the instance or the active generation changed before the commit.
     * DENIED: protection refused the change, or the player is a spectator. INSUFFICIENT_RESOURCE: the journal cannot record
     * the change now (its chunk is unsaved, or 256 operations are pending). CANCELLED: Content stopped before the commit.
     * FAILED: the pending change could not be recorded, or the server threw. Every outcome but APPLIED changed nothing.
     */
    record Changed(AbilityOutcome outcome, Optional<CustomBlockReference> block, Optional<String> state, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.CANCELLED,
            AbilityOutcome.FAILED);

        public Changed {
            Objects.requireNonNull(outcome, "outcome");
            Objects.requireNonNull(block, "block");
            Objects.requireNonNull(state, "state");
            Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A state change cannot report " + outcome.code());
            boolean applied = outcome == AbilityOutcome.APPLIED;
            if (applied != block.isPresent() || applied != state.isPresent())
                throw new IllegalArgumentException("Exactly an applied change names its block and state");
            if (detail.length() > 256) throw new IllegalArgumentException("State change detail exceeds 256 characters");
        }

        public static Changed refused(AbilityOutcome outcome, String detail) {
            return new Changed(outcome, Optional.empty(), Optional.empty(), detail);
        }
    }

    EffectOperation<Changed> change(Request request);
}
