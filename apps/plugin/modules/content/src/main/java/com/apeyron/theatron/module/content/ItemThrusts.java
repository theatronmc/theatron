package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemThrustContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.IntSupplier;

/**
 * Charged thrusts ({@code theatron:item-thrusts}). Content owns the charge because it outlives the
 * program that starts it and ends with its player's hand, life and generation; World owns the strike a
 * release pays for.
 *
 * <p>One charge per player, held to the Item and slot of the stack that started it. Holding costs
 * nothing and changes no stack or movement speed. An optional presenter owns the charge indicator. A charge ends when it is released;
 * when a release finds it below its minimum, past its maximum hold or in another slot; when its player
 * changes slot, drops an item, swaps hands, changes what a hand holds, quits, dies or changes world;
 * when publication retires the generation that started it; when the Extension scope that started it is
 * retired (it outlives the charging program, not its Extension); and when the module closes. Expiry and
 * retirement are judged when a release or a new start looks at the charge, so nothing polls. Server
 * thread only.
 */
final class ItemThrusts {
    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    private final Map<UUID, Charge> charges = new HashMap<>();
    private ItemThrustFeedback feedback;

    void feedback(ItemThrustFeedback next) {
        if (feedback != null) feedback.close();
        feedback = next;
    }

    /** {@code scope} is the Extension scope that started it: live while its generation and binding are. */
    private record Charge(ItemThrustContract.Charge request, int slot, int started, ActiveContentRuntime.Generation generation,
                          BooleanSupplier scope) {}

    ItemThrusts(ActiveContentRuntime content, IntSupplier tick) {
        this.content = Objects.requireNonNull(content, "content");
        this.tick = Objects.requireNonNull(tick, "tick");
    }

    ItemThrustContract.Charged start(ItemThrustContract.Charge request, ItemInteractionAdmission.HeldSlot held) {
        if (held.refusal().isPresent()) return new ItemThrustContract.Charged(outcome(held), false, detail(held));
        int now = tick.getAsInt();
        Charge running = charges.get(request.playerId());
        // A held use button repeats the start every few ticks; the running charge keeps its start.
        if (running != null && running.request().item().equals(request.item()) && running.slot() == held.slot()
            && running.generation() == content.generation() && within(running, now) && running.scope().getAsBoolean())
            return new ItemThrustContract.Charged(AbilityOutcome.APPLIED, false, "Already charging from this slot; the charge keeps its start");
        EffectInvocation.requireActive();
        // The charge outlives the call that starts it, never the Extension that made the call.
        Charge charge = new Charge(request, held.slot(), now, content.generation(), EffectInvocation.captureScope());
        charges.put(request.playerId(), charge);
        if (feedback != null) feedback.start(request.playerId(), now, request.chargeTicks(), request.minimumCharge(),
            request.maximumHoldTicks(), () -> charge.generation() == content.generation() && charge.scope().getAsBoolean());
        return new ItemThrustContract.Charged(AbilityOutcome.APPLIED, true, "started");
    }

    ItemThrustContract.Released release(ItemThrustContract.Release request, ItemInteractionAdmission.HeldSlot held) {
        if (held.refusal().isPresent()) return new ItemThrustContract.Released(outcome(held), OptionalDouble.empty(), detail(held));
        Charge charge = charges.get(request.playerId());
        if (charge == null || !charge.request().item().equals(request.item())) return cancelled("No charge is running for this Item");
        EffectInvocation.requireActive();
        // Whatever the verdict, this release ends the charge: a thrust never waits for a better moment.
        charges.remove(request.playerId());
        if (!charge.scope().getAsBoolean()) {
            if (feedback != null) feedback.hide(request.playerId());
            return cancelled("The Extension that started the charge was retired");
        }
        if (charge.slot() != held.slot() || charge.generation() != content.generation()) {
            if (feedback != null) feedback.hide(request.playerId());
            return cancelled("The charge was started from another slot");
        }
        int now = tick.getAsInt();
        if (!within(charge, now)) {
            if (feedback != null) feedback.rejected(request.playerId(), "Charge expired · right-click to restart");
            return cancelled("Held " + (now - charge.started()) + " ticks, past the maximum of " + charge.request().maximumHoldTicks());
        }
        double fraction = Math.min(1, (double) (now - charge.started()) / charge.request().chargeTicks());
        if (fraction < charge.request().minimumCharge()) {
            if (feedback != null) feedback.rejected(request.playerId(), "Troppo presto · carica almeno al " + Math.round(charge.request().minimumCharge() * 100) + "%");
            return cancelled(String.format(Locale.ROOT, "Released at %.3f, below the minimum of %.3f", fraction, charge.request().minimumCharge()));
        }
        if (feedback != null) feedback.hide(request.playerId());
        return new ItemThrustContract.Released(AbilityOutcome.APPLIED, OptionalDouble.of(fraction),
            "Released after " + (now - charge.started()) + " ticks");
    }

    /** Slot change, drop, hand swap, a hand's Item changing, logout, death and world change. */
    void retirePlayer(UUID player) { charges.remove(player); if (feedback != null) feedback.hide(player); }

    /** Publication retires the generation that started every charge; so does closing the module. */
    void retireAll() { charges.clear(); if (feedback != null) feedback.close(); }

    boolean charging(UUID player) { return charges.containsKey(player); }

    int activeCount() { return charges.size(); }

    private static boolean within(Charge charge, int now) {
        int held = now - charge.started();
        return held >= 0 && held <= charge.request().maximumHoldTicks();
    }

    private static ItemThrustContract.Released cancelled(String detail) {
        return new ItemThrustContract.Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), detail);
    }

    private static AbilityOutcome outcome(ItemInteractionAdmission.HeldSlot held) {
        return held.refusal().orElseThrow() == ItemInteractionAdmission.Refusal.STALE ? AbilityOutcome.STALE : AbilityOutcome.DENIED;
    }

    private static String detail(ItemInteractionAdmission.HeldSlot held) {
        return switch (held.refusal().orElseThrow()) {
            case STALE -> "The source no longer matches a live player's stack, slot and generation";
            case DENIED -> "The source's owner has lapsed";
            case INCOMPATIBLE -> "The source is not a held stack this player may use";
        };
    }
}
