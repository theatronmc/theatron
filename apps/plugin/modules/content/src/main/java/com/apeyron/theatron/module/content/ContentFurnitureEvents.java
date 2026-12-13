package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.content.FurnitureReadContract;
import com.apeyron.theatron.api.content.FurnitureReference;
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
 * Extensions' view of placed furniture: {@code theatron:furniture-queries} and {@code theatron:furniture-events}, over
 * {@link ContentFurnitureRuntime}'s records and module-scoped like them. Server thread only; a reference is detached values. A read
 * reports only a usable instance whose Item is still furniture, and changes nothing. Occurrences come from the one point each
 * action commits, never from the Paper event that asked for it, and are delivered only while the generation that accepted the
 * action is active; a failing callback never stops the others.
 */
final class ContentFurnitureEvents implements FurnitureReadContract, FurnitureEventsContract, AutoCloseable {
    static final int MAX_SUBSCRIPTIONS = 512;

    private final ContentFurnitureRuntime furniture;
    private final ActiveContentRuntime content;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Set<Subscription> subscriptions = new LinkedHashSet<>();
    private boolean closed;

    ContentFurnitureEvents(ContentFurnitureRuntime furniture, ActiveContentRuntime content, BooleanSupplier serverThread,
                           Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.content = Objects.requireNonNull(content, "content");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    @Override public Optional<FurnitureReference> byInstance(UUID instanceId) {
        requireActive();
        Objects.requireNonNull(instanceId, "instanceId");
        return furniture.instance(instanceId).filter(this::readable).map(ContentFurnitureEvents::reference);
    }

    @Override public Optional<FurnitureReference> at(BlockPosition position) {
        requireActive();
        Objects.requireNonNull(position, "position");
        return furniture.at(position).filter(this::readable).map(ContentFurnitureEvents::reference);
    }

    private boolean readable(ContentFurnitureInstance record) {
        return furniture.usable(record.instanceId()) && furniture.profileOf(record) != null;
    }

    @Override public Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener) {
        requireActive();
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(item, "item");
        Objects.requireNonNull(listener, "listener");
        if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS) throw new IllegalStateException("Furniture subscription budget exceeded");
        // Identity: the same callback may own independently closable registrations.
        var subscription = new Subscription(kind, item, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    /** A placement committed: its group stands, its record is committed and one Item was consumed. */
    void placed(ContentFurnitureInstance instance, UUID playerId, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.PLACED, reference(instance), Optional.of(playerId), Optional.empty()));
    }

    /** A removal committed: the group and its blocking cells are gone. */
    void removed(ContentFurnitureInstance instance, UUID playerId, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.REMOVED, reference(instance), Optional.of(playerId), Optional.empty()));
    }

    /** An interaction admitted. */
    void interacted(ContentFurnitureInstance instance, UUID playerId, Interaction interaction, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.INTERACTED, reference(instance), Optional.of(playerId), Optional.of(interaction)));
    }

    /** A state change whose record is durable in the journal. */
    void stateChanged(ContentFurnitureInstance instance, UUID playerId, StateChange change, ActiveContentRuntime.Generation generation) {
        deliver(generation, new Occurrence(Kind.STATE_CHANGED, reference(instance), Optional.of(playerId), Optional.empty(),
            Optional.of(change)));
    }

    /**
     * A player took a seat or a bed, or left one: the one place seats and beds deliver their occupancy kinds from. It is committed
     * now, under the active generation; {@code furniture} is the instance as it is now, or as it was when it went away.
     */
    void occupancy(Kind kind, FurnitureReference furniture, UUID playerId, Occupancy occupancy) {
        deliver(content.generation(), new Occurrence(kind, furniture, Optional.of(playerId), Optional.empty(), Optional.empty(),
            Optional.of(occupancy)));
    }

    /** Test seam and health: live subscriptions. */
    int subscriptions() { return subscriptions.size(); }

    private void deliver(ActiveContentRuntime.Generation generation, Occurrence occurrence) {
        if (closed || subscriptions.isEmpty()) return;
        if (!serverThread.getAsBoolean()) {
            logger.warning("A furniture occurrence was produced off the server thread and is not delivered");
            return;
        }
        // A generation replaced since the action was accepted, or one that no longer has the Item as furniture: nothing.
        if (content.generation() != generation
            || generation.plan().capability(occurrence.furniture().item().key(), ContentFurnitureProfile.class).isEmpty()) return;
        for (var subscription : List.copyOf(subscriptions)) {
            if (closed || content.generation() != generation) return;
            if (!subscriptions.contains(subscription) || subscription.kind != occurrence.kind()
                || !subscription.item.equals(occurrence.furniture().item())) continue;
            try { subscription.listener.accept(occurrence); }
            catch (RuntimeException failure) { logger.log(Level.WARNING, "Furniture subscription failed", failure); }
        }
    }

    static FurnitureReference reference(ContentFurnitureInstance instance) {
        return new FurnitureReference(instance.instanceId(), instance.anchor(),
            new RuntimeResourceReference(ItemReadContract.ITEM_KIND, instance.itemKey()), instance.orientation(), instance.stateRevision());
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Furniture contracts require the server thread");
    }

    private void requireActive() {
        requireThread();
        if (closed) throw new IllegalStateException("Furniture contracts are closed");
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
