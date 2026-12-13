package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

/**
 * The one admission sequence an Extension's request for a spot on placed furniture (a seat, a bed) goes through, so seats and beds
 * admit exactly alike: the instance of that Item, the player online, the spot the player already holds (at most once), the spot
 * free, then the same admission as a click (usable, reach, access, protection through a real preflight), and, since a listener may
 * have changed anything while protection decided, the same checks again before the spot is taken. Server thread.
 */
final class ContentFurnitureSpotRequests {
    private ContentFurnitureSpotRequests() {}

    /** Why a spot cannot be had. */
    record Refusal(AbilityOutcome outcome, String detail) {}

    /** One kind of spot: its answers, and what the sequence asks of it. */
    interface Spots<R> {
        R refused(AbilityOutcome outcome, String detail);

        boolean closed();

        /** The answer for a spot the player already holds (the same one, or a refusal for another), null when they hold none. */
        EffectOperation<R> held(Player player, ContentFurnitureInstance record);

        /** Null when the spot asked for (or, for none, some spot) can be taken; the reason otherwise. */
        Refusal availability(ContentFurnitureInstance record, Player player, OptionalInt requested);

        /** Takes the spot on the instance as it is now; the operation completes once the player is on it. */
        EffectOperation<R> take(ContentFurnitureInstance record, Player player, OptionalInt requested, UUID interactionId);
    }

    static <R> EffectOperation<R> request(ContentFurnitureRuntime furniture, ContentFurnitureInteractions interactions, UUID playerId,
                                          UUID instanceId, RuntimeResourceReference item, OptionalInt requested, Spots<R> spots) {
        if (spots.closed()) return done(spots.refused(AbilityOutcome.CANCELLED, "Content stopped"));
        ContentFurnitureInstance record = furniture.instance(instanceId).orElse(null);
        if (record == null || !record.itemKey().equals(item.key()))
            return done(spots.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "no furniture of that Item has that instance id"));
        Player player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline()) return done(spots.refused(AbilityOutcome.STALE, "the player is not online"));
        EffectOperation<R> held = spots.held(player, record);
        if (held != null) return held;
        Refusal unavailable = spots.availability(record, player, requested);
        if (unavailable != null) return done(spots.refused(unavailable.outcome(), unavailable.detail()));
        var admitted = interactions.admitRequest(new FurnitureInteractionContract.Request(playerId, instanceId, item));
        if (admitted.outcome() != AbilityOutcome.APPLIED) return done(spots.refused(admitted.outcome(), admitted.detail()));
        // A listener may have given the spot away, or one to this player, or changed the instance while protection decided.
        if (spots.closed()) return done(spots.refused(AbilityOutcome.CANCELLED, "Content stopped"));
        held = spots.held(player, record);
        if (held != null) return held;
        ContentFurnitureInstance current = furniture.cached(record.instanceId());
        if (current == null || !furniture.usable(current.instanceId()))
            return done(spots.refused(AbilityOutcome.STALE, "the furniture changed while protection decided"));
        unavailable = spots.availability(current, player, requested);
        if (unavailable != null) return done(spots.refused(unavailable.outcome(), unavailable.detail()));
        return spots.take(current, player, requested, admitted.interactionId().orElseThrow());
    }

    static <R> EffectOperation<R> done(R answer) {
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(answer));
    }
}
