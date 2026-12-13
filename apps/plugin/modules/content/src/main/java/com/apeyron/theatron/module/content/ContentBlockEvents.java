package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.content.CustomBlockReadContract;
import com.apeyron.theatron.api.content.CustomBlockReference;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Extensions' view of placed custom blocks: {@code theatron:custom-block-queries} and {@code theatron:custom-block-events}, over
 * {@link ContentBlockRuntime}'s records and module-scoped like them. Server thread only; a reference is detached values. A read
 * reports a cell only while {@link ContentBlockRuntime#governed} does. Every occurrence names its instance by the root, so a
 * multi-cell block is one PLACE, one BREAK and one INTERACT per click, and a slab merge one more PLACE. Occurrences come from the
 * one place each action commits, never from the Paper event that asked for it, and are delivered only while the generation that
 * accepted the action is active; a failing callback never stops the others.
 */
final class ContentBlockEvents implements CustomBlockReadContract, CustomBlockEventsContract, AutoCloseable {
    static final int MAX_SUBSCRIPTIONS = 512;

    private final ContentBlockRuntime blocks;
    private final ActiveContentRuntime content;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Set<Subscription> subscriptions = new LinkedHashSet<>();
    private boolean closed;

    ContentBlockEvents(ContentBlockRuntime blocks, ActiveContentRuntime content, BooleanSupplier serverThread, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.content = Objects.requireNonNull(content, "content");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    @Override public Optional<CustomBlockReference> at(BlockPosition position) {
        requireActive();
        Objects.requireNonNull(position, "position");
        return blocks.governed(position).map(governed -> reference(governed.instance()));
    }

    @Override public Optional<CustomBlockReference> byRoot(BlockPosition root) {
        return at(root).filter(block -> block.root().equals(root));
    }

    @Override public Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener) {
        requireActive();
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(item, "item");
        Objects.requireNonNull(listener, "listener");
        if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS) throw new IllegalStateException("Custom block subscription budget exceeded");
        // Identity: the same callback may own independently closable registrations.
        var subscription = new Subscription(kind, item, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    /** A placement committed: its records are committed and its item consumed. */
    void placed(ContentBlockInstance instance, UUID playerId, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.PLACE, instanceReference(instance), Optional.of(playerId), Optional.empty()));
    }

    /** A removal committed: a player's break, or a support that went ({@code playerId} empty). */
    void broken(ContentBlockInstance instance, Optional<UUID> playerId, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.BREAK, instanceReference(instance), playerId, Optional.empty()));
    }

    /** A click protection allowed, answered by one binding of the profile. */
    void interacted(ContentBlockInstance instance, UUID playerId, Interaction interaction, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.INTERACT, instanceReference(instance), Optional.of(playerId), Optional.of(interaction)));
    }

    /** A state change committed: one per instance, named by its root whichever cell was clicked. */
    void stateChanged(ContentBlockInstance instance, UUID playerId, String previous, String current, Optional<String> bindingId,
                      ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.STATE_CHANGED, instanceReference(instance), Optional.of(playerId), Optional.empty(),
            Optional.of(new StateChange(previous, current, bindingId))));
    }

    /** Test seam and health: live subscriptions. */
    int subscriptions() { return subscriptions.size(); }

    private void deliver(ActiveContentRuntime.Generation generation, Occurrence occurrence) {
        if (closed || subscriptions.isEmpty()) return;
        if (!serverThread.getAsBoolean()) {
            logger.warning("A custom block occurrence was produced off the server thread and is not delivered");
            return;
        }
        // A generation replaced since the action was accepted, or one that no longer places the Item as a block: nothing.
        if (content.generation() != generation
            || generation.plan().capability(occurrence.block().item().key(), ContentBlockProfile.class).isEmpty()) return;
        for (var subscription : List.copyOf(subscriptions)) {
            if (closed || content.generation() != generation) return;
            if (!subscriptions.contains(subscription) || subscription.kind != occurrence.kind()
                || !subscription.item.equals(occurrence.block().item())) continue;
            try { subscription.listener.accept(occurrence); }
            catch (RuntimeException failure) { logger.log(Level.WARNING, "Custom block subscription failed", failure); }
        }
    }

    /** A read's reference: the cell's own record, with its instance's root. */
    static CustomBlockReference reference(ContentBlockInstance instance) {
        return new CustomBlockReference(instance.position(), instance.root(),
            new RuntimeResourceReference(ItemReadContract.ITEM_KIND, instance.itemKey()), instance.stateRevision());
    }

    /** An occurrence's reference: the instance, named by its root cell whichever of its cells the action reached. */
    static CustomBlockReference instanceReference(ContentBlockInstance instance) {
        return new CustomBlockReference(instance.root(), instance.root(),
            new RuntimeResourceReference(ItemReadContract.ITEM_KIND, instance.itemKey()), instance.stateRevision());
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Custom block contracts require the server thread");
    }

    private void requireActive() {
        requireThread();
        if (closed) throw new IllegalStateException("Custom block contracts are closed");
    }

    @Override public void close() {
        closed = true;
        subscriptions.clear();
    }

    private static final class Subscription {
        final Kind kind;
        final RuntimeResourceReference item;
        final Consumer<Occurrence> listener;

        Subscription(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener) {
            this.kind = kind; this.item = item; this.listener = listener;
        }
    }
}
