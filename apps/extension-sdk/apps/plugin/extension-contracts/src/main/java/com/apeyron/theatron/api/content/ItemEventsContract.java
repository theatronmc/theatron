package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldLocation;

import java.util.Objects;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.function.Consumer;

/** Local observations, not authorization to mutate or retroactively cancel a Paper event. */
public interface ItemEventsContract {
    /**
     * 4.5 adds DROP and PICKUP, observed after the uncancelled vanilla event (ADR-0138): each emits once
     * with the stack, its amount, material and the player's location, and never cancels the event. 4.4
     * carries causation on the BREAK a block operation generated; 4.3 added the causation of
     * observations an ability generated (HIT and KILL); 4.2 the damage every HIT dealt; 4.1 shared
     * filtering and physical left/right, main/off ingress.
     */
    String VERSION = "4.5.0";
    Capability<ItemEventsContract> CAPABILITY = new Capability<>("theatron:item-events", ItemEventsContract.class);

    Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener);

    enum Kind { INTERACT, HIT, KILL, PROJECTILE_HIT, BREAK, PLACE, CONSUME, EQUIP, UNEQUIP, DROP, PICKUP }
    enum Button { LEFT, RIGHT }
    enum Slot { MAIN_HAND, OFF_HAND, HEAD, CHEST, LEGS, FEET }

    sealed interface Target permits Air, Block, Entity {}
    record Air(WorldLocation origin) implements Target {
        public Air { Objects.requireNonNull(origin, "origin"); }
    }
    record Block(BlockPosition position, String material) implements Target {
        public Block { Objects.requireNonNull(position, "position"); Objects.requireNonNull(material, "material"); }
    }
    record Entity(UUID entityId, WorldLocation location, boolean living) implements Target {
        public Entity { Objects.requireNonNull(entityId, "entityId"); Objects.requireNonNull(location, "location"); }
    }
    /**
     * {@code damage} is present exactly on HIT: the health the accepted hit removed, which is Paper's
     * final damage capped at the victim's health when the hit was accepted. Always finite and positive.
     * {@code causation} is present exactly on an observation an ability operation generated: the
     * generated frame that was current when Paper reported the event (or, for KILL, the killing hit).
     */
    record Occurrence(Kind kind, UUID playerId, ItemReadContract.Snapshot item,
                      Optional<Slot> slot, Optional<Button> button, Optional<Target> target,
                      WorldLocation actionLocation, Optional<UUID> sourceId, OptionalDouble damage,
                      Optional<AbilityCausation> causation) {
        public Occurrence(Kind kind, UUID playerId, ItemReadContract.Snapshot item,
                          Optional<Slot> slot, Optional<Button> button, Optional<Target> target, WorldLocation actionLocation) {
            this(kind, playerId, item, slot, button, target, actionLocation, Optional.empty());
        }
        public Occurrence(Kind kind, UUID playerId, ItemReadContract.Snapshot item, Optional<Slot> slot,
                          Optional<Button> button, Optional<Target> target, WorldLocation actionLocation, Optional<UUID> sourceId) {
            this(kind, playerId, item, slot, button, target, actionLocation, sourceId, OptionalDouble.empty());
        }
        public Occurrence(Kind kind, UUID playerId, ItemReadContract.Snapshot item, Optional<Slot> slot, Optional<Button> button,
                          Optional<Target> target, WorldLocation actionLocation, Optional<UUID> sourceId, OptionalDouble damage) {
            this(kind, playerId, item, slot, button, target, actionLocation, sourceId, damage, Optional.empty());
        }
        public Occurrence {
            Objects.requireNonNull(kind, "kind"); Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(item, "item"); Objects.requireNonNull(slot, "slot");
            Objects.requireNonNull(button, "button"); Objects.requireNonNull(target, "target");
            Objects.requireNonNull(actionLocation, "actionLocation");
            Objects.requireNonNull(sourceId, "sourceId"); Objects.requireNonNull(damage, "damage");
            Objects.requireNonNull(causation, "causation");
            if ((kind == Kind.INTERACT) != button.isPresent())
                throw new IllegalArgumentException("Only interactions carry a button");
            if ((kind == Kind.HIT) != damage.isPresent())
                throw new IllegalArgumentException("Exactly hits carry the damage they dealt");
            if (damage.isPresent() && !(Double.isFinite(damage.getAsDouble()) && damage.getAsDouble() > 0))
                throw new IllegalArgumentException("Hit damage must be finite and positive");
            if (causation.isPresent() && !causation.get().generated())
                throw new IllegalArgumentException("Only generated observations carry causation");
        }
    }
}
