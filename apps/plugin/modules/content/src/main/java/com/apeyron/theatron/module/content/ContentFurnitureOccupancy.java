package com.apeyron.theatron.module.content;

import java.util.UUID;

/**
 * Who occupies placed furniture (its seats, its beds) and the lifecycle every kind of occupancy follows, told in one fixed order by
 * {@link ContentFurnitureRuntime} and {@link ContentFurnitureStates}. Server thread; nothing of it is ever saved.
 */
interface ContentFurnitureOccupancy {
    /** Whether the player holds (or is about to take) a spot of this kind anywhere. */
    boolean holds(UUID playerId);

    /** The instance stopped being usable: its spots are released, their players put down where it is safe. */
    void closed(ContentFurnitureInstance instance, ContentFurnitureRuntime.Closure closure);

    /** The instance entered a state that switches its seats (and so its beds) off. */
    void closedByState(ContentFurnitureInstance instance);

    /** A new plan: a spot whose Item is no longer furniture, whose profile changed or that no longer exists is released. */
    void afterPublication();

    /** Before a removal changes the world: every occupant is put down. False, with the removal refused, when one cannot be. */
    boolean vacate(ContentFurnitureInstance record);
}
