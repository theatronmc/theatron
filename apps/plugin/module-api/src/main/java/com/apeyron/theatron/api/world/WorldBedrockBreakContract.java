package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.function.BooleanSupplier;

/**
 * Bedrock breaking (Sprint 133 Ticket 14): the one request that may break bedrock. World serves it on its
 * block-operation seam — the same job budget, the same per-player lifecycle and the same protected player
 * break as {@link WorldBlockOperationsContract} — so Paper's {@code BlockBreakEvent} still gives every
 * protection plugin the decision a normal break gets. Every other request kind keeps refusing bedrock, and
 * every other block of World's unbreakable set stays refused for this one too.
 *
 * <p>Module-only on purpose: the extension coordinator never binds it, so no Extension package can ask for
 * bedrock. Content asks, and only when a tool whose Item explicitly enables bedrock has dug the block for its
 * configured time. Server thread only.
 */
public interface WorldBedrockBreakContract {
    Capability<WorldBedrockBreakContract> CAPABILITY =
        new Capability<>("theatron:bedrock-breaks", WorldBedrockBreakContract.class);

    /** The bedrock block at {@code position}, broken as {@code playerId}; {@code ability} names the asker for causation. */
    record BreakBedrock(UUID playerId, BlockPosition position, String ability) {
        public BreakBedrock {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(position, "position");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * Breaks the block on a later tick, as a one-block job, through the player's own break with the tool in
     * the slot that held it at admission. {@code current} is asked every tick until then and immediately
     * before the break; once it says no the job ends cancelled and nothing changes. The outcome follows
     * {@link WorldBlockOperationsContract.Outcome}: APPLIED with one change, DENIED when protection refused,
     * NO_ELIGIBLE_TARGET when the block is not loaded bedrock, INSUFFICIENT_RESOURCE when the player already
     * has a job or the server's budget is full, STALE when the player, world or tool is not current, CANCELLED
     * on logout, death, world change, {@code current} saying no or World closing.
     */
    CompletionStage<WorldBlockOperationsContract.Outcome> breakBedrock(BreakBedrock request, BooleanSupplier current);
}
