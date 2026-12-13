package com.apeyron.theatron.api.world;

/**
 * A bounded region in front of a player, measured from the eye along the current view direction
 * (Sprint 133). A target's position is the point of its bounding box nearest the view axis at the
 * depth of the box's centre, so an entity the player looks straight at is always inside, whatever its
 * size or distance. Charged thrust (Ticket 08) is the line; the cone attack is the cone.
 */
public sealed interface EntityTargetShape permits EntityTargetShape.Cone, EntityTargetShape.Line {
    /** Farthest reach of any shape, in blocks. */
    double MAX_RANGE = 32;

    double range();

    /** Within {@code range} blocks and at most half of {@code angle} degrees off the view axis. */
    record Cone(double range, double angle) implements EntityTargetShape {
        public Cone {
            requireRange(range);
            if (!Double.isFinite(angle) || angle < 1 || angle > 180)
                throw new IllegalArgumentException("Cone angle must be between 1 and 180 degrees");
        }
    }

    /** Ahead of the eye within {@code range} blocks and at most {@code radius} blocks from the view axis. */
    record Line(double range, double radius) implements EntityTargetShape {
        public Line {
            requireRange(range);
            if (!Double.isFinite(radius) || radius < 0.1 || radius > 4)
                throw new IllegalArgumentException("Line radius must be between 0.1 and 4 blocks");
        }
    }

    private static void requireRange(double range) {
        if (!Double.isFinite(range) || range < 1 || range > MAX_RANGE)
            throw new IllegalArgumentException("Range must be between 1 and " + (int) MAX_RANGE + " blocks");
    }
}
