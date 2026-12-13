package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * World's one protected, budgeted block-operation seam (Sprint 133 Ticket 09). Later world
 * operations — farming, explosion terrain, Sprint 134's custom blocks — add request kinds here
 * rather than build a second queue or a second protection decision.
 *
 * <p>A job captures its blocks without loading chunks and then works through them over server
 * ticks, at most {@link #MUTATIONS_PER_TICK} changes per tick across every job. When a block's turn
 * comes it is checked again — chunk still loaded, material still the one captured, not in a fixed
 * unbreakable set, harvestable by the tool actually held — and then broken through the player's
 * own break, so Paper's {@code BlockBreakEvent} gives every protection plugin the decision a normal
 * break gets, and Paper applies native drops and tool durability once. A job is partial, never
 * all-or-nothing: the outcome reports what changed and what was skipped.
 */
public interface WorldBlockOperationsContract extends AtMostOnceModuleContract {
    /** 1.2 adds {@link #water} and {@link #refill} (Ticket 13); 1.1 {@link #harvest} (Ticket 12). */
    String VERSION = "1.2.0";
    Capability<WorldBlockOperationsContract> CAPABILITY =
        new Capability<>("theatron:block-operations", WorldBlockOperationsContract.class);

    int MAX_RADIUS = 4;
    /** Layers above and below the origin a harvest reaches. */
    int MAX_HARVEST_HEIGHT = 4;
    /** Farmland's own moisture range is 0–7; watering raises it to a target of at least 1. */
    int MAX_MOISTURE = 7;
    /** How far a refill looks for water, in blocks. */
    int REFILL_REACH = 5;
    int MAX_LAYERS = 16;
    /** Selected blocks per job: the shape without the observed origin. */
    int MAX_SELECTED = 256;
    /** Bulk jobs at once, server-wide; each player has at most one. */
    int MAX_JOBS = 32;
    /** Block changes per server tick, across every job. A ceiling, not a target. */
    int MUTATIONS_PER_TICK = 32;

    /** Actual crops a harvest may take, each with the plain seed that replants it and the soil it needs. */
    enum Crop { WHEAT, CARROTS, POTATOES, BEETROOTS, NETHER_WART }

    /** Which blocks a job may select, by the native tool family that mines them; ANY keeps the tool's own rule. */
    enum Mineable { ANY, PICKAXE, AXE, SHOVEL, HOE }

    /**
     * Break the area around {@code origin}, the block the player just broke: a square of side
     * {@code 2 × radius + 1} in the plane facing the player, {@code layers} deep away from them.
     * {@code ability} names the entry that asks, for causation and diagnostics.
     */
    record AreaBreak(UUID playerId, BlockPosition origin, int radius, int layers, Mineable mineable, String ability)
        implements EffectRequest {
        public AreaBreak {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(origin, "origin");
            Objects.requireNonNull(mineable, "mineable");
            if (radius < 0 || radius > MAX_RADIUS) throw new IllegalArgumentException("Radius must be between 0 and " + MAX_RADIUS);
            if (layers < 1 || layers > MAX_LAYERS) throw new IllegalArgumentException("Layers must be between 1 and " + MAX_LAYERS);
            int selected = (2 * radius + 1) * (2 * radius + 1) * layers - 1;
            if (selected < 1 || selected > MAX_SELECTED)
                throw new IllegalArgumentException("An area selects 1 to " + MAX_SELECTED + " blocks besides its origin");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
        public int selected() { return (2 * radius + 1) * (2 * radius + 1) * layers - 1; }
    }

    /**
     * What a job did. APPLIED: every block was visited and at least one broke. PARTIAL: the job
     * stopped early (the tool broke or left the hand, or the job ran out of time) after at least one
     * block broke. NO_ELIGIBLE_TARGET: nothing could be broken. DENIED: protection refused every
     * block, or the request would recurse through its own generated breaks or past depth 4.
     * INSUFFICIENT_RESOURCE: the per-player or server job budget is full. STALE: the player, world or
     * tool was not current at submission. CANCELLED: logout, death, world change, retirement or
     * provider loss stopped it. FAILED: the server threw. Refusals before any work report zero counts.
     */
    record Outcome(AbilityOutcome outcome, int changed, int skipped, String detail) {
        private static final EnumSet<AbilityOutcome> CHANGED = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.PARTIAL);
        private static final EnumSet<AbilityOutcome> UNCHANGED = EnumSet.of(AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.INSUFFICIENT_RESOURCE);
        public Outcome {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (changed < 0 || skipped < 0 || changed + skipped > MAX_SELECTED)
                throw new IllegalArgumentException("Counts must be between 0 and " + MAX_SELECTED);
            // Cancelled and failed jobs may stop before or after a change; the others say which by their name.
            if (CHANGED.contains(outcome) && changed == 0) throw new IllegalArgumentException(outcome.code() + " changed a block");
            if (UNCHANGED.contains(outcome) && changed > 0) throw new IllegalArgumentException(outcome.code() + " changed nothing");
            if (outcome == AbilityOutcome.INSUFFICIENT_RESOURCE && skipped > 0)
                throw new IllegalArgumentException("A full budget is refused before any work");
            if (detail.length() > 256) throw new IllegalArgumentException("Outcome detail exceeds 256 characters");
        }
        public static Outcome refused(AbilityOutcome outcome, String detail) { return new Outcome(outcome, 0, 0, detail); }
    }

    /**
     * Harvest the mature crops of {@code crops} in the box {@code radius} around {@code origin} and
     * {@code height} layers above and below it, nearest first. Each crop is broken as the player, like an
     * area break; with {@code replant}, a plain seed from the player's inventory plants it again, only on
     * the crop's soil and only where a real placement is allowed. A crop that cannot be replanted stays
     * harvested and no seed is taken.
     */
    record Harvest(UUID playerId, BlockPosition origin, int radius, int height, Set<Crop> crops, boolean replant, String ability)
        implements EffectRequest {
        public Harvest {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(origin, "origin");
            crops = Set.copyOf(Objects.requireNonNull(crops, "crops"));
            if (radius < 0 || radius > MAX_RADIUS) throw new IllegalArgumentException("Radius must be between 0 and " + MAX_RADIUS);
            if (height < 0 || height > MAX_HARVEST_HEIGHT)
                throw new IllegalArgumentException("Height must be between 0 and " + MAX_HARVEST_HEIGHT);
            if (crops.isEmpty()) throw new IllegalArgumentException("A harvest names at least one crop");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * What a harvest did, under the same rules as {@link Outcome}: {@code harvested} crops broke and
     * {@code replanted} of them were planted again. PARTIAL also covers a harvest that finished with some
     * crop not replanted (no seed, wrong soil, placement refused): harvested, not replanted.
     */
    record Harvested(AbilityOutcome outcome, int harvested, int replanted, int skipped, String detail) {
        public Harvested {
            new Outcome(outcome, harvested, skipped, detail);
            if (replanted < 0 || replanted > harvested) throw new IllegalArgumentException("Only a harvested crop is replanted");
        }
        public static Harvested refused(AbilityOutcome outcome, String detail) { return new Harvested(outcome, 0, 0, 0, detail); }
    }

    EffectOperation<Outcome> breakArea(AreaBreak request);

    EffectOperation<Harvested> harvest(Harvest request);

    /**
     * Moisten the dry farmland in the square {@code radius} around {@code origin}, on its layer and the one
     * below (so a click on a crop reaches the farmland under it), up to {@code moisture}. Each block asks
     * protection as the player's own block change; nothing grows faster and no chunk is loaded. The outcome
     * counts farmland moistened and skipped, as {@link Outcome} does for broken blocks.
     */
    record Water(UUID playerId, BlockPosition origin, int radius, int moisture, String ability) implements EffectRequest {
        public Water {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(origin, "origin");
            if (radius < 0 || radius > MAX_RADIUS) throw new IllegalArgumentException("Radius must be between 0 and " + MAX_RADIUS);
            if (moisture < 1 || moisture > MAX_MOISTURE) throw new IllegalArgumentException("Moisture must be between 1 and " + MAX_MOISTURE);
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    EffectOperation<Outcome> water(Water request);

    /** Where a refill found its water. */
    enum Source { WATER, CAULDRON }

    /**
     * Fill from the water source or water cauldron the player looks at within {@link #REFILL_REACH} blocks.
     * A source stays as it is; a cauldron loses one level, as filling a bottle does, and Paper's
     * {@code CauldronLevelChangeEvent} lets protection keep it.
     */
    record Refill(UUID playerId, String ability) implements EffectRequest {
        public Refill {
            Objects.requireNonNull(playerId, "playerId");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /** APPLIED names the source; NO_ELIGIBLE_TARGET is no water in reach; DENIED protection or the recursion cap. */
    record Refilled(AbilityOutcome outcome, Optional<Source> source, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.FAILED);
        public Refilled {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(source, "source"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A refill cannot report " + outcome.code());
            if ((outcome == AbilityOutcome.APPLIED) != source.isPresent()) throw new IllegalArgumentException("Exactly an applied refill names its source");
            if (detail.length() > 256) throw new IllegalArgumentException("Refill detail exceeds 256 characters");
        }
        public static Refilled refused(AbilityOutcome outcome, String detail) { return new Refilled(outcome, Optional.empty(), detail); }
    }

    EffectOperation<Refilled> refill(Refill request);
}
