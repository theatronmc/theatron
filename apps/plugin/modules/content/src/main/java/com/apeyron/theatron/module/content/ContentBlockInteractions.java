package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.GameMode;
import org.bukkit.block.Block;
import org.bukkit.event.Event;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.IntSupplier;

/**
 * Clicks on placed custom blocks and the one policy for their backing's native use. Server thread. At {@code HIGHEST}, before
 * Content changes the event, protection's decision on a click at a governed instance is read (a spectator's never counts); then a
 * right click meets the profile's {@code nativeUse}. At {@code MONITOR} an allowed click is reported once per matching binding,
 * if the instance and generation are still current. A denial after Content's read is seen only where Content left the use
 * allowed, so protection is expected below {@code HIGHEST}. Paper's off-hand repeat of a right click is not reported again.
 */
final class ContentBlockInteractions {
    private final ContentBlockRuntime blocks;
    private final ContentBlockEvents events;
    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    /** The click read at HIGHEST, reported at MONITOR if it is still the event being raised. */
    private Admitted pending;
    /** Per player, the tick and cell of the last reported main-hand right click: its off-hand repeat is the same click. */
    private final Map<UUID, LastClick> lastRight = new HashMap<>();

    private static final class Admitted {
        final PlayerInteractEvent event;
        final ContentBlockInstance instance;
        /** The profile that governed the instance at the click: its binding transitions. */
        ContentBlockProfile profile;
        final ActiveContentRuntime.Generation generation;
        final CustomBlockEventsContract.Hand hand;
        final CustomBlockEventsContract.Click click;
        final boolean sneaking;
        final List<String> bindings;
        /** Content denied the block's use itself after reading protection's decision. */
        boolean contentDenied;

        Admitted(PlayerInteractEvent event, ContentBlockInstance instance, ActiveContentRuntime.Generation generation,
                 CustomBlockEventsContract.Hand hand, CustomBlockEventsContract.Click click, boolean sneaking, List<String> bindings,
                 boolean contentDenied) {
            this.event = event; this.instance = instance; this.generation = generation; this.hand = hand; this.click = click;
            this.sneaking = sneaking; this.bindings = bindings; this.contentDenied = contentDenied;
        }
    }

    private record LastClick(int tick, BlockPosition position) {}

    ContentBlockInteractions(ContentBlockRuntime blocks, ContentBlockEvents events, ActiveContentRuntime content, IntSupplier tick) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.events = Objects.requireNonNull(events, "events");
        this.content = Objects.requireNonNull(content, "content");
        this.tick = Objects.requireNonNull(tick, "tick");
    }

    /** {@code HIGHEST}: protection's decision is read, then the native-use policy applies to a right click on a governed instance. */
    void admit(PlayerInteractEvent event) {
        pending = null;
        Block clicked = event.getClickedBlock();
        Action action = event.getAction();
        if (clicked == null || event.getHand() == null || action != Action.RIGHT_CLICK_BLOCK && action != Action.LEFT_CLICK_BLOCK) return;
        var governed = blocks.governed(clicked).orElse(null);
        if (governed == null) return;
        boolean right = action == Action.RIGHT_CLICK_BLOCK;
        // Read before the policy below changes the event: a click whose block use protection denied is no interaction.
        boolean allowed = event.useInteractedBlock() != Event.Result.DENY && event.getPlayer().getGameMode() != GameMode.SPECTATOR;
        boolean denies = right && governed.profile().nativeUse() == ContentBlockProfile.NativeUse.DENY;
        if (denies) event.setUseInteractedBlock(Event.Result.DENY);
        if (!allowed) return;
        boolean sneaking = event.getPlayer().isSneaking();
        List<String> bindings = governed.profile().bindings(right ? ContentBlockProfile.Click.RIGHT : ContentBlockProfile.Click.LEFT, sneaking);
        if (bindings.isEmpty()) return;
        pending = new Admitted(event, governed.instance(), content.generation(),
            event.getHand() == EquipmentSlot.OFF_HAND ? CustomBlockEventsContract.Hand.OFF : CustomBlockEventsContract.Hand.MAIN,
            right ? CustomBlockEventsContract.Click.RIGHT : CustomBlockEventsContract.Click.LEFT, sneaking, bindings, denies);
        pending.profile = governed.profile();
    }

    /** Content denied the click's block use itself (a placement it reserved), after protection's decision was read. */
    void deniedByContent(PlayerInteractEvent event) {
        if (pending != null && pending.event == event) pending.contentDenied = true;
    }

    /** {@code MONITOR}: every plugin has decided. The click read at {@code HIGHEST} is reported once per binding it matched. */
    void observed(PlayerInteractEvent event) {
        Admitted admitted = pending;
        if (admitted == null || admitted.event != event) return;
        pending = null;
        if (event.useInteractedBlock() == Event.Result.DENY && !admitted.contentDenied) return;
        if (content.generation() != admitted.generation || !blocks.current(admitted.instance)) return;
        UUID playerId = event.getPlayer().getUniqueId();
        if (admitted.click == CustomBlockEventsContract.Click.RIGHT) {
            int now = tick.getAsInt();
            BlockPosition position = admitted.instance.position();
            if (admitted.hand == CustomBlockEventsContract.Hand.OFF) {
                LastClick last = lastRight.get(playerId);
                if (last != null && last.tick() == now && last.position().equals(position)) return;
            } else {
                lastRight.put(playerId, new LastClick(now, position));
            }
        }
        for (String binding : admitted.bindings) {
            events.interacted(admitted.instance, playerId,
                new CustomBlockEventsContract.Interaction(admitted.hand, admitted.click, admitted.sneaking, binding), admitted.generation);
        }
        // A reported binding that carries a transition asks for it; validation lets one click carry at most one.
        for (String binding : admitted.bindings) {
            var transition = admitted.profile.states().transitions().get(binding);
            if (transition == null) continue;
            blocks.states().transition(admitted.instance, playerId, binding, transition);
            break;
        }
    }

    /** The player left: nothing of theirs is remembered. */
    void forget(UUID playerId) {
        lastRight.remove(playerId);
    }
}
