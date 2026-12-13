package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.chat.ChatPresentation;
import net.kyori.adventure.text.minimessage.MiniMessage;
import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryView;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataType;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.UUID;

/** Deployment-scoped backpack UI over durable state owned by the module store. */
final class BukkitBackpackMechanicListener implements Listener, AutoCloseable {
    private static final MiniMessage MINI_MESSAGE = MiniMessage.miniMessage();
    private static final NamespacedKey BACKPACK_ID = new NamespacedKey("theatron", "backpack_id");
    /** The revision the stack last closed at: a fencing token that tells a copy from the original. */
    private static final NamespacedKey BACKPACK_TOKEN = new NamespacedKey("theatron", "backpack_revision");
    private static final String QUARANTINED =
        "This backpack is quarantined: two copies presented its identity. Its contents are preserved.";
    /** PlayerInventory index of the off hand. */
    private static final int OFF_HAND_SLOT = 40;

    private final ContentPlan plan;
    private final ContentItemFactory items;
    private final ContentBackpackStateStore store;
    private final Map<String, ContentPlan.BackpackCapability> capabilities;
    private final ContentContainerSessions containers;
    private final MainThread mainThread;
    private boolean closed;

    BukkitBackpackMechanicListener(
        ContentPlan plan,
        ContentItemFactory items,
        ContentBackpackStateStore store,
        ContentContainerSessions containers,
        MainThread mainThread
    ) {
        this.plan = Objects.requireNonNull(plan, "content plan");
        this.items = Objects.requireNonNull(items, "content item factory");
        this.store = Objects.requireNonNull(store, "backpack state store");
        this.containers = Objects.requireNonNull(containers, "container sessions");
        this.mainThread = Objects.requireNonNull(mainThread, "main thread");
        Map<String, ContentPlan.BackpackCapability> prepared = new TreeMap<>();
        for (ContentPlan.ItemDefinition item : plan.items().values()) {
            item.capability(ContentPlan.BackpackCapability.class)
                .ifPresent(capability -> prepared.put(item.key(), capability));
        }
        capabilities = Map.copyOf(prepared);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onOpen(PlayerInteractEvent event) {
        if (closed || !event.getAction().isRightClick() || event.getHand() == null) return;
        if (event.getClickedBlock() != null && event.useItemInHand() == Event.Result.DENY) return;
        ItemStack stack = event.getItem();
        String itemKey = items.itemKey(stack);
        ContentPlan.BackpackCapability capability = itemKey == null ? null : capabilities.get(itemKey);
        if (capability == null) {
            // A stack that already owns a container but whose Definition was retired: say so rather
            // than letting the click fall through to vanilla as though it were an ordinary item.
            if (itemKey != null && backpackId(stack, false) != null) {
                event.setCancelled(true);
                event.getPlayer().sendMessage(ChatPresentation.warning(
                    "This backpack is no longer available. Its contents are preserved."));
            }
            return;
        }
        event.setCancelled(true);
        if (stack.getAmount() != 1) {
            event.getPlayer().sendMessage(ChatPresentation.error("Backpack items cannot be stacked."));
            return;
        }
        int slot = heldSlot(event);
        UUID backpackId = backpackId(stack, true);
        if (backpackId == null) {
            event.getPlayer().sendMessage(ChatPresentation.error("This backpack has an invalid identity."));
            return;
        }
        // Written back explicitly: the API does not promise the event's stack mirrors the held one,
        // and an identity that never reached the inventory would open a new container on every use.
        ItemStack inHand = event.getPlayer().getInventory().getItem(slot);
        if (inHand != null && inHand != stack && backpackId(inHand, false) == null
            && itemKey.equals(items.itemKey(inHand))) {
            event.getPlayer().getInventory().setItem(slot, stack);
        }
        UUID owner = containers.holder(ContentContainerSessions.Owner.backpack(backpackId));
        if (owner != null && !owner.equals(event.getPlayer().getUniqueId())) {
            event.getPlayer().sendMessage(ChatPresentation.warning("This backpack is already open."));
            return;
        }
        closeSession(event.getPlayer().getUniqueId());

        ContentPlan.ItemDefinition definition = plan.items().get(itemKey);
        final ContentBackpackStateStore.BackpackState state;
        try {
            state = store.load(backpackId);
        } catch (ContentBackpackStoreUnavailable unavailable) {
            event.getPlayer().sendMessage(ChatPresentation.warning(switch (unavailable.reason()) {
                case FAILED -> "Backpack storage failed to start. Its contents are safe; tell an operator.";
                case FAILING -> "This backpack is not saving. Its contents are safe in memory; tell an operator.";
                case CLOSING -> "Backpack storage is shutting down. Try again after the restart.";
                case STARTING -> "Backpack storage is still starting. Try again shortly.";
            }));
            return;
        } catch (ContentBackpackConflict conflict) {
            event.getPlayer().sendMessage(ChatPresentation.error(QUARANTINED));
            return;
        }
        if (state != null && !state.itemKey().equals(itemKey)) {
            event.getPlayer().sendMessage(ChatPresentation.error(
                "This backpack identity belongs to different Content."));
            return;
        }
        // Read from the held stack, not the event's: closing this player's previous session just stamped
        // the held stack, and the event's may be a copy taken before that stamp.
        ItemStack held = event.getPlayer().getInventory().getItem(slot);
        Long presented = token(backpackId.equals(backpackId(held, false)) ? held : stack);
        if (conflicting(state, presented)) {
            store.quarantineConflict(backpackId, "player " + event.getPlayer().getUniqueId()
                + " presented revision " + presented + "; stored revision "
                + (state == null ? "none" : String.valueOf(state.revision())));
            event.getPlayer().sendMessage(ChatPresentation.error(QUARANTINED));
            return;
        }
        // An existing instance keeps the capacity it was granted; only a new one takes today's rows.
        int rows = state != null && state.rows() > 0 ? state.rows() : capability.rows();
        int inventorySize = rows * 9;
        if (state != null && hasOverflow(state.contents(), inventorySize)) {
            event.getPlayer().sendMessage(ChatPresentation.error(
                "This backpack contains items outside its current size."));
            return;
        }
        Inventory inventory = Bukkit.createInventory(null, inventorySize,
            MINI_MESSAGE.deserialize(definition.presentation().name()));
        restore(inventory, state == null ? null : state.contents());
        UUID viewer = event.getPlayer().getUniqueId();
        ContentContainerSessions.Session session = new ContentContainerSessions.Session(
            ContentContainerSessions.Owner.backpack(backpackId), itemKey, inventory, viewer,
            state == null ? 0L : state.revision(), slot, this::isBackpack);
        // Reserved before the marker is written, so a second open cannot race this one while it waits.
        if (!containers.open(session)) {
            event.getPlayer().sendMessage(ChatPresentation.warning("This backpack is already open."));
            return;
        }
        // The view — the only way to transfer — opens only once the dirty marker is on disk. Written
        // off the main thread, then handed back; nothing here blocks the tick.
        store.markDirty(backpackId, itemKey, viewer, session.revision())
            .whenComplete((ignored, failure) -> mainThread.execute(() -> {
                if (failure != null) {
                    abandon(session);
                    Player player = Bukkit.getPlayer(viewer);
                    if (player != null) player.sendMessage(ChatPresentation.warning(
                        "Backpack storage could not prepare this backpack. Try again shortly."));
                    return;
                }
                finishOpen(session);
            }));
    }

    /**
     * Everything may have changed while the marker was written: the player left, moved the stack, or
     * the deployment retired. Only a session still exactly as reserved gets its view.
     */
    private void finishOpen(ContentContainerSessions.Session session) {
        Player player = Bukkit.getPlayer(session.viewer());
        boolean current = !closed && player != null && player.isOnline()
            && containers.of(session.viewer()) == session
            && (session.slot() < 0 || session.owner().id().equals(
                backpackId(player.getInventory().getItem(session.slot()), false)));
        if (!current) {
            abandon(session);
            return;
        }
        InventoryView view = player.openInventory(session.inventory());
        if (view == null) {
            // Another plugin refused the view, so nothing could have been transferred into it.
            abandon(session);
            return;
        }
        containers.opened(session);
    }

    /**
     * Releases an open that never got its view. Only while it still holds its reservation: a session
     * replaced by a newer open was already closed and saved, and the marker now belongs to the newer
     * one.
     */
    private void abandon(ContentContainerSessions.Session session) {
        if (containers.of(session.viewer()) != session) return;
        containers.forget(session.viewer());
        store.abandonDirty(session.owner().id());
    }

    /** The viewer's backpack session; a furniture instance's container is its own runtime's. */
    private ContentContainerSessions.Session session(UUID viewer) {
        return containers.of(viewer, ContentContainerSessions.Kind.BACKPACK);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClick(InventoryClickEvent event) {
        ContentContainerSessions.Session session = session(event.getWhoClicked().getUniqueId());
        if (session == null || !event.getView().getTopInventory().equals(session.inventory())) return;
        // Every gesture that can carry a stack into this view is named explicitly, so a gesture
        // added by a future Minecraft version fails closed here rather than passing unexamined.
        // Double-click collect needs no scan of its own: it gathers only stacks similar to the
        // cursor, and a backpack on the cursor is already refused below.
        ItemStack hotbar = event.getHotbarButton() < 0 ? null
            : event.getWhoClicked().getInventory().getItem(event.getHotbarButton());
        ItemStack offhand = event.getClick() == ClickType.SWAP_OFFHAND
            ? event.getWhoClicked().getInventory().getItemInOffHand() : null;
        if (session.refuses(event.getCursor()) || session.refuses(event.getCurrentItem())
            || session.refuses(hotbar) || session.refuses(offhand)) {
            refuse(event);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onDrag(InventoryDragEvent event) {
        ContentContainerSessions.Session session = session(event.getWhoClicked().getUniqueId());
        if (session == null || !event.getView().getTopInventory().equals(session.inventory())) return;
        boolean entersBackpack = event.getRawSlots().stream()
            .anyMatch(slot -> slot < session.inventory().getSize());
        if (entersBackpack && event.getNewItems().values().stream().anyMatch(session::refuses)) {
            event.setCancelled(true);
            event.getWhoClicked().sendMessage(ChatPresentation.error(
                "A backpack cannot contain another backpack."));
        }
    }

    /**
     * A click that survived every listener is about to change the view, so a transfer decided before it
     * is stale. Conservative: any settled click in the view counts, whether or not it moves an item.
     */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onClickSettled(InventoryClickEvent event) {
        viewChanged(event.getWhoClicked().getUniqueId(), event.getView());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDragSettled(InventoryDragEvent event) {
        viewChanged(event.getWhoClicked().getUniqueId(), event.getView());
    }

    private void viewChanged(UUID viewer, InventoryView view) {
        ContentContainerSessions.Session session = session(viewer);
        if (session != null && session.inventory().equals(view.getTopInventory())) containers.changed(viewer);
    }

    /**
     * A hopper cannot address a session inventory today, because it is created with no holder. The
     * guard exists so that giving sessions a holder later cannot silently open an automation route
     * around the single owner.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onHopperMove(org.bukkit.event.inventory.InventoryMoveItemEvent event) {
        for (UUID viewer : containers.viewers()) {
            ContentContainerSessions.Session session = containers.of(viewer);
            if (session == null) continue;
            if (session.inventory().equals(event.getDestination())
                || session.inventory().equals(event.getSource())) {
                event.setCancelled(true);
                return;
            }
        }
    }

    private static void refuse(InventoryClickEvent event) {
        event.setCancelled(true);
        event.getWhoClicked().sendMessage(ChatPresentation.error(
            "A backpack cannot contain another backpack."));
    }

    @EventHandler
    public void onClose(InventoryCloseEvent event) {
        ContentContainerSessions.Session session = session(event.getPlayer().getUniqueId());
        if (session == null || !event.getView().getTopInventory().equals(session.inventory())) return;
        closeSession(event.getPlayer().getUniqueId());
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        closeSession(event.getPlayer().getUniqueId());
    }

    /** Movement of the open container's own stack is refused while its session is open. */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onDrop(PlayerDropItemEvent event) {
        if (isOpenSessionStack(event.getPlayer().getUniqueId(), event.getItemDrop().getItemStack())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onSwapHands(PlayerSwapHandItemsEvent event) {
        UUID viewer = event.getPlayer().getUniqueId();
        if (isOpenSessionStack(viewer, event.getMainHandItem()) || isOpenSessionStack(viewer, event.getOffHandItem())) {
            event.setCancelled(true);
        }
    }

    /**
     * Death cannot be refused, so the session drains before drops are resolved. The drops are stamped
     * as well as the inventory: they are copies taken before this event, and an unstamped drop would
     * look like a stale copy the next time it opened. Another plugin can still cancel the death, so the
     * view closes too: left open with no session behind it, anything taken out would duplicate and
     * anything put in would be lost.
     */
    @EventHandler(priority = EventPriority.LOWEST)
    public void onDeath(PlayerDeathEvent event) {
        Player player = event.getEntity();
        ContentContainerSessions.Session session = session(player.getUniqueId());
        if (session == null) return;
        long revision = closeSession(player.getUniqueId());
        stampMatching(event.getDrops(), session.owner().id(), revision);
        stampMatching(event.getItemsToKeep(), session.owner().id(), revision);
        if (session.inventory().equals(player.getOpenInventory().getTopInventory())) player.closeInventory();
    }

    private long closeSession(UUID playerId) {
        ContentContainerSessions.Session session = session(playerId);
        if (session == null) return ContentBackpackStateStore.STALE;
        // Saved before the session is forgotten: a throwing store leaves ownership in place so the
        // close can be retried rather than losing the contents.
        long revision = store.save(session.owner().id(), session.itemKey(),
            cloneContents(session.inventory().getContents()), session.inventory().getSize() / 9);
        // The marker stays until the write at this revision reaches disk: a crash before then leaves it
        // behind, and the container is quarantined at the next start instead of trusted.
        store.clearDirtyWhenDurable(session.owner().id(), revision);
        containers.forget(playerId);
        // The stack that closed carries the revision it closed at. A copy taken before this close
        // still carries the older one, so the next time either presents itself it disagrees with the
        // record and the container is withdrawn instead of opening twice.
        stampHeld(Bukkit.getPlayer(playerId), session, revision);
        return revision;
    }

    private boolean isOpenSessionStack(UUID viewer, ItemStack stack) {
        ContentContainerSessions.Session session = session(viewer);
        return session != null && session.owner().id().equals(backpackId(stack, false));
    }

    /**
     * A record is only ever written by a close, and a close stamps the stack that closed it, so once a
     * record exists the stack must present exactly its revision. An older revision is a copy taken
     * before the last close; no revision at all is a copy taken during the first session, before any
     * stamp existed; a revision for a record that does not exist was lost or came from elsewhere.
     * Each would open a second authoritative container. Only a stack with neither is genuinely new.
     * There is no installed population to grandfather, so no unstamped stack is excused.
     */
    private static boolean conflicting(ContentBackpackStateStore.BackpackState state, Long presented) {
        if (state == null) return presented != null;
        return presented == null || presented != state.revision();
    }

    private void stampHeld(Player player, ContentContainerSessions.Session session, long revision) {
        if (player == null || revision < 0) return;
        var inventory = player.getInventory();
        UUID container = session.owner().id();
        if (session.slot() >= 0) {
            ItemStack held = inventory.getItem(session.slot());
            if (stamp(held, container, revision)) inventory.setItem(session.slot(), held);
            return;
        }
        // Slot unknown: stamp only when exactly one stack claims the container, never a copy beside it.
        ItemStack[] contents = inventory.getContents();
        int match = -1;
        for (int index = 0; index < contents.length; index++) {
            if (!container.equals(backpackId(contents[index], false))) continue;
            if (match >= 0) return;
            match = index;
        }
        if (match >= 0 && stamp(contents[match], container, revision)) inventory.setItem(match, contents[match]);
    }

    private static void stampMatching(List<ItemStack> stacks, UUID backpackId, long revision) {
        if (stacks == null) return;
        for (ItemStack stack : stacks) stamp(stack, backpackId, revision);
    }

    private static boolean stamp(ItemStack stack, UUID backpackId, long revision) {
        if (revision < 0 || !backpackId.equals(backpackId(stack, false))) return false;
        ItemMeta metadata = stack.getItemMeta();
        metadata.getPersistentDataContainer().set(BACKPACK_TOKEN, PersistentDataType.LONG, revision);
        stack.setItemMeta(metadata);
        return true;
    }

    private static Long token(ItemStack stack) {
        if (stack == null || !stack.hasItemMeta()) return null;
        return stack.getItemMeta().getPersistentDataContainer().get(BACKPACK_TOKEN, PersistentDataType.LONG);
    }

    private static int heldSlot(PlayerInteractEvent event) {
        return event.getHand() == EquipmentSlot.OFF_HAND
            ? OFF_HAND_SLOT : event.getPlayer().getInventory().getHeldItemSlot();
    }

    /** A stack carrying a backpack's container identity, whatever plan is active. */
    static boolean carriesContainer(ItemStack stack) {
        return backpackId(stack, false) != null;
    }

    /** A stack that owns a container, or one that would get one on first open. */
    private boolean isBackpack(ItemStack stack) {
        if (backpackId(stack, false) != null) return true;
        String itemKey = items.itemKey(stack);
        return itemKey != null && capabilities.containsKey(itemKey);
    }

    private static UUID backpackId(ItemStack stack, boolean create) {
        if (stack == null || !stack.hasItemMeta()) return null;
        ItemMeta metadata = stack.getItemMeta();
        String stored = metadata.getPersistentDataContainer().get(BACKPACK_ID, PersistentDataType.STRING);
        if (stored != null) {
            try {
                return UUID.fromString(stored);
            } catch (IllegalArgumentException invalid) {
                return null;
            }
        }
        if (!create) return null;
        UUID generated = UUID.randomUUID();
        metadata.getPersistentDataContainer().set(BACKPACK_ID, PersistentDataType.STRING, generated.toString());
        stack.setItemMeta(metadata);
        return generated;
    }

    private static void restore(Inventory inventory, ItemStack[] contents) {
        if (contents == null) return;
        for (int slot = 0; slot < Math.min(contents.length, inventory.getSize()); slot++) {
            ItemStack item = contents[slot];
            if (item != null) inventory.setItem(slot, item.clone());
        }
    }

    private static ItemStack[] cloneContents(ItemStack[] contents) {
        ItemStack[] copy = new ItemStack[contents.length];
        for (int index = 0; index < contents.length; index++) {
            copy[index] = contents[index] == null ? null : contents[index].clone();
        }
        return copy;
    }

    @Override
    public void close() {
        if (closed) return;
        RuntimeException failure = null;
        for (UUID playerId : containers.viewers()) {
            if (session(playerId) == null) continue;
            Player player = Bukkit.getPlayer(playerId);
            if (player != null) {
                try {
                    player.closeInventory();
                } catch (RuntimeException closeFailure) {
                    failure = append(failure, closeFailure);
                }
            }
            try {
                closeSession(playerId);
            } catch (RuntimeException saveFailure) {
                failure = append(failure, saveFailure);
            }
        }
        if (failure != null) throw failure;
        closed = true;
    }

    private static boolean hasOverflow(ItemStack[] contents, int inventorySize) {
        for (int slot = inventorySize; slot < contents.length; slot++) {
            ItemStack item = contents[slot];
            if (item != null && !item.getType().isAir() && item.getAmount() > 0) return true;
        }
        return false;
    }

    private static RuntimeException append(RuntimeException failure, RuntimeException next) {
        if (failure == null) return next;
        failure.addSuppressed(next);
        return failure;
    }
}
