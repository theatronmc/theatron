package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemContainerContract;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalLong;
import java.util.UUID;
import java.util.function.Predicate;

/**
 * The single authority over every open container session: who holds it, whether its view is open,
 * which stacks it refuses, and the revision a transfer must present.
 *
 * <p>Two routes change a session's view. A native gesture is inspected by the backpack listener and,
 * once admitted, executed by vanilla; it reports each settled change here so the revision moves on.
 * An Extension transfer is decided and applied here by {@link #move}. Both are held to the same
 * session, the same refusal rule ({@link Session#refuses}) and the same revision, so a transfer
 * decided before any change on either route is refused rather than applied against state it never
 * saw. Native clicks are deliberately not re-executed through {@code move}: vanilla owns their
 * mechanics, and this class owns only whether they may happen.
 *
 * <p>Sessions are module-scoped rather than deployment-scoped: a session must outlive the listener that
 * opened it, or replacing a deployment while a container is open would strand its contents.
 *
 * <p>Every method requires the server thread. State is deliberately plain maps, not concurrent ones:
 * making them thread-safe would suggest off-thread use is supported, and it is not.
 */
final class ContentContainerSessions {
    /** What owns a container: a backpack stack's identity, or a placed furniture instance. */
    enum Kind { BACKPACK, FURNITURE }

    /**
     * A container's identity and its owner. The id is the container's key in the store, so one id is one
     * container whichever owner presents it, and at most one viewer holds it.
     */
    record Owner(Kind kind, UUID id) {
        Owner {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(id, "container id");
        }

        static Owner backpack(UUID id) { return new Owner(Kind.BACKPACK, id); }

        static Owner furniture(UUID instanceId) { return new Owner(Kind.FURNITURE, instanceId); }
    }

    /**
     * One physical container and its live view. {@code revision} is the store revision the session was
     * admitted at, recorded in its dirty marker; transfers present the view revision instead, which
     * {@link #revision} reads. {@code slot} is where the physical stack sat when the session opened, so
     * the close can stamp exactly that stack and never a copy beside it; -1 when it is not known.
     * {@code backpacks} recognises a backpack stack, opened or not; only the listener knows the plan.
     * {@code accepts} is how many of the view's first slots take items in: the rest (a furniture container whose profile shrank
     * below what it holds) only give items back, so nothing is ever cut off and nothing new goes where no capacity is.
     */
    record Session(Owner owner, String itemKey, Inventory inventory, UUID viewer, long revision, int slot,
                   Predicate<ItemStack> backpacks, int accepts) {
        Session {
            Objects.requireNonNull(owner, "owner");
            Objects.requireNonNull(itemKey, "item key");
            Objects.requireNonNull(inventory, "inventory");
            Objects.requireNonNull(viewer, "viewer");
            Objects.requireNonNull(backpacks, "backpack predicate");
            if (accepts < 0 || accepts > inventory.getSize()) throw new IllegalArgumentException("accepting slots lie inside the view");
        }

        /** Every slot of the view takes items in. */
        Session(Owner owner, String itemKey, Inventory inventory, UUID viewer, long revision, int slot, Predicate<ItemStack> backpacks) {
            this(owner, itemKey, inventory, viewer, revision, slot, backpacks, inventory.getSize());
        }

        /**
         * The one refusal rule both routes share: no backpack moves while this view is open. That keeps
         * a backpack out of the container, and keeps the session's own stack locked where it opened.
         */
        boolean refuses(ItemStack stack) {
            return stack != null && !stack.getType().isAir() && backpacks.test(stack);
        }
    }

    /** What a session record cannot hold: whether its view opened, and its current view revision. */
    private static final class Held {
        private final Session session;
        private boolean opened;
        private long revision;

        private Held(Session session) {
            this.session = session;
        }
    }

    private final Map<UUID, Held> byViewer = new HashMap<>();
    /** The viewer holding each container, by container id. */
    private final Map<UUID, UUID> holders = new HashMap<>();
    /** Module-wide, so a revision read in one session can never match a later session by accident. */
    private long revisions;

    /**
     * Refused when another viewer already holds this container (there are no shared viewers), and when this viewer holds another
     * container: its owner closes that one first, so a session is never replaced behind the owner that must save it.
     */
    boolean open(Session session) {
        UUID existing = holders.get(session.owner().id());
        if (existing != null && !existing.equals(session.viewer())) return false;
        Held current = byViewer.get(session.viewer());
        if (current != null && !current.session.owner().id().equals(session.owner().id())) return false;
        byViewer.put(session.viewer(), new Held(session));
        holders.put(session.owner().id(), session.viewer());
        return true;
    }

    /**
     * The view is on screen. Until now the session only reserved its container: its dirty marker may
     * not be durable yet, and an open abandoned before this point is forgotten without a save, so no
     * transfer may put anything into it.
     */
    void opened(Session session) {
        Held held = byViewer.get(session.viewer());
        if (held == null || held.session != session) return;
        held.opened = true;
        held.revision = ++revisions;
    }

    /** A settled native gesture changed the view; any transfer decided before it is now stale. */
    void changed(UUID viewer) {
        Held held = byViewer.get(viewer);
        if (held != null && held.opened) held.revision = ++revisions;
    }

    /** The revision a transfer must present; empty while there is no open view to transfer against. */
    OptionalLong revision(UUID viewer) {
        Held held = byViewer.get(viewer);
        return held == null || !held.opened ? OptionalLong.empty() : OptionalLong.of(held.revision);
    }

    /** The viewer holding this container, whichever owner it was opened for; null when nobody does. */
    UUID holder(Owner owner) {
        return holders.get(owner.id());
    }

    Session of(UUID viewer) {
        Held held = byViewer.get(viewer);
        return held == null ? null : held.session;
    }

    /** The viewer's session when it is one of this kind of owner's; null otherwise. */
    Session of(UUID viewer, Kind kind) {
        Session session = of(viewer);
        return session != null && session.owner().kind() == kind ? session : null;
    }

    Session forget(UUID viewer) {
        Held held = byViewer.remove(viewer);
        if (held == null) return null;
        holders.remove(held.session.owner().id(), viewer);
        return held.session;
    }

    java.util.Collection<UUID> viewers() {
        return java.util.List.copyOf(byViewer.keySet());
    }

    /**
     * Decides and applies one Extension transfer against the open view. It is validated against the
     * same session, refusal rule and revision the native route answers to, applies wholly or not at
     * all, and an applied move advances the revision like any other change.
     */
    ItemContainerContract.Result move(ItemContainerContract.Request request) {
        Held held = byViewer.get(request.playerId());
        if (held == null || !held.opened) return ItemContainerContract.Result.NO_SESSION;
        if (held.revision != request.expectedRevision()) return ItemContainerContract.Result.STALE;
        Session session = held.session;

        Inventory container = session.inventory();
        ItemStack source = slot(session, request.from(), container);
        if (source == null || source.getType().isAir()) return ItemContainerContract.Result.SLOT_UNAVAILABLE;
        if (session.refuses(source)) return ItemContainerContract.Result.SLOT_UNAVAILABLE;
        if (source.getAmount() < request.amount()) return ItemContainerContract.Result.INSUFFICIENT;

        ItemStack destination = slot(session, request.to(), container);
        if (destination != null && !destination.getType().isAir()) {
            if (session.refuses(destination) || !destination.isSimilar(source)) {
                return ItemContainerContract.Result.SLOT_UNAVAILABLE;
            }
            if (destination.getAmount() + request.amount() > destination.getMaxStackSize()) {
                return ItemContainerContract.Result.LIMIT;
            }
        }
        if (!withinBounds(session, request.from(), container) || !withinBounds(session, request.to(), container)) {
            return ItemContainerContract.Result.SLOT_UNAVAILABLE;
        }
        // A slot beyond the container's capacity only gives items back.
        if (request.to().side() == ItemContainerContract.Side.CONTAINER && request.to().index() >= session.accepts()) {
            return ItemContainerContract.Result.SLOT_UNAVAILABLE;
        }

        // Decided entirely before anything is written, so a refusal never leaves a half-move behind.
        ItemStack moved = source.clone();
        moved.setAmount(request.amount());
        if (destination == null || destination.getType().isAir()) {
            put(session, request.to(), container, moved);
        } else {
            ItemStack merged = destination.clone();
            merged.setAmount(destination.getAmount() + request.amount());
            put(session, request.to(), container, merged);
        }
        if (source.getAmount() == request.amount()) {
            put(session, request.from(), container, null);
        } else {
            ItemStack remaining = source.clone();
            remaining.setAmount(source.getAmount() - request.amount());
            put(session, request.from(), container, remaining);
        }
        held.revision = ++revisions;
        return ItemContainerContract.Result.APPLIED;
    }

    private static boolean withinBounds(Session session, ItemContainerContract.ContainerSlot slot, Inventory container) {
        int size = slot.side() == ItemContainerContract.Side.CONTAINER
            ? container.getSize()
            : playerInventorySize(session);
        return slot.index() < size;
    }

    private static int playerInventorySize(Session session) {
        var player = org.bukkit.Bukkit.getPlayer(session.viewer());
        return player == null ? 0 : player.getInventory().getSize();
    }

    private static ItemStack slot(Session session, ItemContainerContract.ContainerSlot slot, Inventory container) {
        if (!withinBounds(session, slot, container)) return null;
        if (slot.side() == ItemContainerContract.Side.CONTAINER) return container.getItem(slot.index());
        var player = org.bukkit.Bukkit.getPlayer(session.viewer());
        return player == null ? null : player.getInventory().getItem(slot.index());
    }

    private static void put(Session session, ItemContainerContract.ContainerSlot slot, Inventory container, ItemStack stack) {
        if (slot.side() == ItemContainerContract.Side.CONTAINER) {
            container.setItem(slot.index(), stack);
            return;
        }
        var player = org.bukkit.Bukkit.getPlayer(session.viewer());
        if (player != null) player.getInventory().setItem(slot.index(), stack);
    }
}
