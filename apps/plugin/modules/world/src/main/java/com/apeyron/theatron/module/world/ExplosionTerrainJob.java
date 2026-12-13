package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.bukkit.entity.Player;

/**
 * An explosion's terrain on World's block-operation budget (Sprint 133 Ticket 10): the cells it reached,
 * captured at the impact, broken one per visit through {@link ProtectedBlockBreak#blast}. Before every
 * block it asks again that the player is online, alive and in the job's world and that the projectile's
 * owner still holds it. No tool is involved: protection alone decides an explosion's break.
 */
final class ExplosionTerrainJob extends BlockOperationJobs.Job {
    private final Function<UUID, Player> players;
    private final UUID worldId;
    private final List<BlastSelection.Cell> cells;
    private final AbilityCausation frame;
    private final BooleanSupplier owner;
    private int next;

    ExplosionTerrainJob(Function<UUID, Player> players, UUID playerId, UUID worldId, List<BlastSelection.Cell> cells,
                        AbilityCausation frame, BooleanSupplier owner) {
        super(playerId);
        this.players = Objects.requireNonNull(players); this.worldId = Objects.requireNonNull(worldId);
        this.cells = List.copyOf(cells); this.frame = Objects.requireNonNull(frame); this.owner = Objects.requireNonNull(owner);
    }

    @Override int remaining() { return cells.size() - next; }

    @Override Optional<Outcome> interrupted(long tick) {
        Player player = players.apply(playerId);
        if (player == null || !player.isOnline()) return Optional.of(cancelled("the player left"));
        if (player.isDead()) return Optional.of(cancelled("the player died"));
        if (!player.getWorld().getUID().equals(worldId)) return Optional.of(cancelled("the player changed world"));
        if (!owner.getAsBoolean()) return Optional.of(cancelled("the projectile's owner was retired"));
        if (expired(tick)) return Optional.of(stopped(AbilityOutcome.CANCELLED, "the job ran out of time"));
        return Optional.empty();
    }

    @Override int visit(long tick) {
        var interruption = interrupted(tick);
        if (interruption.isPresent()) { finish(interruption.get()); return 0; }
        Player player = players.apply(playerId);
        var cell = cells.get(next++);
        var result = ProtectedBlockBreak.blast(player, player.getWorld(), cell.x(), cell.y(), cell.z(), cell.material(), frame);
        count(result);
        if (next == cells.size()) finish(finished());
        return result == ProtectedBlockBreak.Result.CHANGED ? 1 : 0;
    }
}
