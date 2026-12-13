package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damage;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damaged;
import com.apeyron.theatron.api.world.WorldEntityTargetsContract;
import com.apeyron.theatron.api.world.WorldExplosionContract;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.bukkit.World;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.util.BoundingBox;
import org.bukkit.util.Vector;

/**
 * World's explosions at an Item projectile's impact. Every hit is World's one confirmed damage path
 * ({@link WorldEntityEffectsRuntime#confirm}) credited to the player; the terrain, when asked for, is
 * one job on the shared block-operation budget ({@link WorldBlockOperationsRuntime#breakBlast}).
 * Targets are shaped abilities' targets ({@link WorldTargetSelection#eligible}): never the player,
 * their pets or mount, armour stands, invulnerable or creative players. Selection reads loaded chunks
 * and loaded entities only, and no fire is ever placed.
 */
final class WorldExplosionsRuntime implements WorldExplosionContract, AutoCloseable {
    /** Refusals, most serious first, for an impact in which nothing landed. */
    private static final List<AbilityOutcome> REASONS = List.of(AbilityOutcome.FAILED, AbilityOutcome.STALE,
        AbilityOutcome.DENIED, AbilityOutcome.CANCELLED);
    /** Exposure samples sit this fraction of the way in from the box's corners. */
    private static final double INSET = 0.1;
    private final Function<UUID, Player> players;
    private final Function<UUID, World> worlds;
    private final Function<UUID, Entity> entities;
    private final WorldEntityEffectsRuntime damage;
    private final WorldBlockOperationsRuntime blocks;
    private final BooleanSupplier serverThread;
    private boolean active = true;

    WorldExplosionsRuntime(Function<UUID, Player> players, Function<UUID, World> worlds, Function<UUID, Entity> entities,
                           WorldEntityEffectsRuntime damage, WorldBlockOperationsRuntime blocks, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players); this.worlds = Objects.requireNonNull(worlds);
        this.entities = Objects.requireNonNull(entities); this.damage = Objects.requireNonNull(damage);
        this.blocks = Objects.requireNonNull(blocks); this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public Exploded explode(Explosion request, BooleanSupplier owner) {
        requireActive();
        Objects.requireNonNull(request, "request"); Objects.requireNonNull(owner, "owner");
        Player caster = players.apply(request.playerId());
        if (!available(caster)) return nothing(AbilityOutcome.STALE, "The attributed player is unavailable");
        World world = worlds.apply(request.location().worldId());
        if (world == null || !caster.getWorld().getUID().equals(world.getUID()))
            return nothing(AbilityOutcome.STALE, "The impact is not in the player's world");
        if (!owner.getAsBoolean()) return nothing(AbilityOutcome.CANCELLED, "The projectile's owner was retired");
        var current = AbilityCausation.current();
        // Refused before anything is selected: an impact beyond the cap raises no event and breaks nothing.
        if (current.isPresent() && current.get().depth() >= AbilityCausation.MAX_DEPTH)
            return nothing(AbilityOutcome.DENIED, "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was dealt or broken");
        // Inside the launch's frame every hit and break is one level deeper. With none the impact is its own
        // chain, so all its hits and breaks share it.
        var frame = current.orElseGet(() -> new AbilityCausation(UUID.randomUUID(), 0, Optional.empty(), Optional.empty(), Optional.empty()));
        return AbilityCausation.within(frame, () -> detonate(caster, world, request, frame, owner));
    }

    private Exploded detonate(Player caster, World world, Explosion request, AbilityCausation frame, BooleanSupplier owner) {
        var at = request.location();
        var centre = new Vector(at.x(), at.y(), at.z());
        // Vanilla settles which blocks an explosion reaches before it hurts anyone; so does this.
        var cells = request.terrain() && request.power() > 0
            ? BlastSelection.cells(world, at.x(), at.y(), at.z(), request.power(), request.kind().charged()) : List.<BlastSelection.Cell>of();
        var hits = new ArrayList<Hit>();
        request.struck().map(entities).filter(entity -> WorldTargetSelection.eligible(caster, entity))
            .ifPresent(entity -> hits.add(new Hit((LivingEntity) entity, request.kind().impactDamage())));
        if (request.power() > 0) hits.addAll(blast(caster, world, centre, request.power()));
        int applied = 0;
        double dealt = 0;
        var skipped = new EnumMap<AbilityOutcome, Integer>(AbilityOutcome.class);
        for (var hit : hits) {
            Damaged result;
            try {
                result = damage.confirm(new Damage(caster.getUniqueId(), hit.target().getUniqueId(), hit.amount(), request.ability()));
            } catch (RuntimeException failure) {
                // Before anything landed this fails exactly like one damage call; after, it reports what landed.
                if (applied == 0) throw failure;
                skipped.merge(AbilityOutcome.FAILED, 1, Integer::sum);
                break;
            }
            if (result.outcome() == AbilityOutcome.APPLIED) { applied++; dealt += result.dealt().getAsDouble(); }
            else skipped.merge(result.outcome(), 1, Integer::sum);
            // A player who is gone is attributed nothing further.
            if (result.outcome() == AbilityOutcome.STALE) break;
        }
        CompletionStage<Outcome> terrain;
        if (!request.terrain() || request.power() == 0) terrain = done(AbilityOutcome.NO_ELIGIBLE_TARGET, "Terrain is off: no block changes");
        else if (!available(caster)) terrain = done(AbilityOutcome.STALE, "The attributed player is unavailable");
        else if (!owner.getAsBoolean()) terrain = done(AbilityOutcome.CANCELLED, "The projectile's owner was retired");
        else terrain = blocks.breakBlast(caster, world, cells, frame.generate(request.ability()).orElseThrow(), owner);
        int unattempted = hits.size() - applied - skipped.values().stream().mapToInt(Integer::intValue).sum();
        String detail = "Damaged " + applied + " of " + hits.size() + " hits"
            + (skipped.isEmpty() ? "" : "; " + skipped.entrySet().stream().map(entry -> entry.getKey().code() + " " + entry.getValue())
                .collect(Collectors.joining(", ")))
            + (unattempted > 0 ? "; not attempted " + unattempted : "")
            + (cells.isEmpty() ? "" : "; " + cells.size() + " blocks reached");
        if (detail.length() > 256) detail = detail.substring(0, 256);
        if (applied > 0) return new Exploded(applied == hits.size() ? AbilityOutcome.APPLIED : AbilityOutcome.PARTIAL,
            applied, dealt, terrain, detail);
        var reason = REASONS.stream().filter(skipped::containsKey).findFirst().orElse(AbilityOutcome.NO_ELIGIBLE_TARGET);
        return new Exploded(reason, 0, 0, terrain, detail);
    }

    /**
     * Vanilla's explosion damage: every eligible living entity whose feet are within twice the power of the
     * centre takes ((e² + e) / 2) × 7 × 2p + 1, where e is (1 − distance / 2p) × exposure. Nearest first,
     * ties by UUID, at most {@link WorldEntityTargetsContract#MAX_TARGETS}; exposure is traced only for those.
     */
    private List<Hit> blast(Player caster, World world, Vector centre, double power) {
        double diameter = 2 * power;
        var candidates = new ArrayList<Candidate>();
        // Paper answers from the loaded entity sections only; nothing here loads a chunk.
        for (Entity entity : world.getNearbyEntities(centre.toLocation(world), diameter + 1, diameter + 1, diameter + 1,
                entity -> WorldTargetSelection.eligible(caster, entity))) {
            double distance = entity.getLocation().toVector().distance(centre);
            if (distance <= diameter) candidates.add(new Candidate((LivingEntity) entity, distance));
        }
        candidates.sort(Comparator.comparingDouble(Candidate::distance).thenComparing(candidate -> candidate.target().getUniqueId()));
        var hits = new ArrayList<Hit>();
        for (var candidate : candidates.subList(0, Math.min(candidates.size(), WorldEntityTargetsContract.MAX_TARGETS))) {
            double impact = (1 - candidate.distance() / diameter) * exposure(world, centre, candidate.target().getBoundingBox());
            hits.add(new Hit(candidate.target(), (impact * impact + impact) / 2 * 7 * diameter + 1));
        }
        return hits;
    }

    /**
     * The fraction of the box the explosion sees. Vanilla samples a grid over the box and traces each point
     * to the centre; this samples the box's centre and its eight corners pulled in by a tenth, with World's
     * own line of sight, which never loads a chunk.
     */
    static double exposure(World world, Vector centre, BoundingBox box) {
        var middle = box.getCenter();
        int seen = 0;
        for (int corner = -1; corner < 8; corner++) {
            var point = corner < 0 ? middle.clone() : new Vector(
                (corner & 1) == 0 ? box.getMinX() : box.getMaxX(),
                (corner & 2) == 0 ? box.getMinY() : box.getMaxY(),
                (corner & 4) == 0 ? box.getMinZ() : box.getMaxZ()).subtract(middle).multiply(1 - INSET).add(middle);
            if (WorldTargetSelection.visible(world, point, centre, point.distance(centre))) seen++;
        }
        return seen / 9.0;
    }

    private static Exploded nothing(AbilityOutcome outcome, String detail) {
        return new Exploded(outcome, 0, 0, done(outcome, detail), detail);
    }

    private static CompletionStage<Outcome> done(AbilityOutcome outcome, String detail) {
        return CompletableFuture.completedFuture(Outcome.refused(outcome, detail));
    }

    private static boolean available(Player player) { return player != null && player.isOnline() && !player.isDead(); }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("Explosions require the active server thread");
    }

    @Override public void close() { active = false; }

    private record Hit(LivingEntity target, double amount) {}
    private record Candidate(LivingEntity target, double distance) {}
}
