package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.content.FurnitureStorageContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.minimessage.MiniMessage;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.entity.HumanEntity;
import org.bukkit.entity.Player;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryMoveItemEvent;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.InventoryView;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Furniture instances' containers, and {@code theatron:furniture-storage}. Server thread; module-scoped with
 * {@link ContentFurnitureRuntime}. A container's id is its instance's: its contents live in Content's one container store (the
 * backpacks', with its dirty marker, persisted revision, retained failed writes and crash quarantine) and its session in the one
 * {@link ContentContainerSessions} authority, so one viewer holds it and transfers present the view revision as in a backpack.
 * An admitted click whose state allows storage, or a request, reserves it and writes the marker; once that is on disk a {@code STORAGE}
 * lane unit rechecks and opens the view. Every end saves. A removal asks {@link #removable} first; nothing here ever drops an item.
 */
final class ContentFurnitureStorage implements FurnitureStorageContract, AutoCloseable {

    /** What a removal may do about the instance's container. Every value but {@code CLEAR} and {@code WAIT} refuses it. */
    enum Gate { CLEAR, WAIT, HOLDS, QUARANTINED, FAILING, UNAVAILABLE }

    /** Why a session, or a reservation before its view, ended; {@code STATE}: the instance entered a state that closes its storage. */
    enum End { CLOSED, LOGGED_OUT, DIED, CHANGED_WORLD, DRAINED, REMOVED, UNLOADED, CONFLICTED, RETIRED, STOPPED, REFUSED, FAILED, STALE,
        STATE }

    private static final MiniMessage MINI_MESSAGE = MiniMessage.miniMessage();
    /** Clicks on a slot beyond the container's capacity that only give items back; anything else there is refused. */
    private static final Set<String> GIVES_BACK = Set.of("PICKUP_ALL", "PICKUP_HALF", "PICKUP_ONE", "PICKUP_SOME",
        "MOVE_TO_OTHER_INVENTORY", "DROP_ALL_SLOT", "DROP_ONE_SLOT", "COLLECT_TO_CURSOR", "NOTHING");
    private static final Set<String> SWAPS = Set.of("HOTBAR_SWAP", "HOTBAR_MOVE_AND_READD");

    /** What a clicking player is told of a refusal; a refusal without one says nothing. */
    enum Tell { REMOVING, STARTING, QUARANTINED, FAILING, IN_USE, OTHER_CONTENT, UNPREPARED }

    private record Refusal(AbilityOutcome outcome, String detail, Tell tell) {
        Opened opened() { return Opened.refused(outcome, detail); }
    }

    /** A reservation made, or why not. */
    private record Reserved(Opening opening, Refusal refusal) {
        static Reserved refused(AbilityOutcome outcome, String detail, Tell tell) {
            return new Reserved(null, new Refusal(outcome, detail, tell));
        }
    }

    /** One reservation, then one open view. */
    private static final class Opening {
        final UUID playerId;
        final UUID instanceId;
        final UUID interactionId;
        final ContentContainerSessions.Session session;
        final com.apeyron.theatron.api.content.FurnitureReference furniture;
        final ActiveContentRuntime.Generation generation;
        /** The profile's capacity when it was reserved: a changed one never opens this view. */
        final int capacity;
        final CompletableFuture<Opened> completion = new CompletableFuture<>();
        boolean open;

        Opening(UUID playerId, ContentFurnitureInstance record, UUID interactionId, ContentContainerSessions.Session session,
                ActiveContentRuntime.Generation generation, int capacity) {
            this.playerId = playerId; this.instanceId = record.instanceId(); this.interactionId = interactionId;
            this.session = session; this.furniture = ContentFurnitureEvents.reference(record); this.generation = generation;
            this.capacity = capacity;
        }
    }

    private final ContentFurnitureRuntime furniture;
    private final ContentFurnitureInteractions interactions;
    private final ActiveContentRuntime content;
    private final ContentBlockBudget budget;
    /** Null for a runtime built without a container store: then no container ever opens, so none can hold anything. */
    private final ContentBackpackStateStore store;
    private final ContentContainerSessions sessions;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Map<UUID, Opening> byPlayer = new LinkedHashMap<>();
    private final Map<UUID, Opening> byInstance = new HashMap<>();
    private final ArrayDeque<Opening> views = new ArrayDeque<>();
    /** Open views an event ended: each closes, saved, from a later tick. */
    private final ArrayDeque<Ending> endings = new ArrayDeque<>();
    private BiConsumer<UUID, End> ends = (player, end) -> {};
    /** The session Content is closing now: the close event its view raises is not the player's own. */
    private Opening closing;
    private boolean closed;

    /** A marker landing hands its reservation back on the server thread; the view opens as one unit, as the tick allows. A view an
     * event ended closes as one unit from a later tick. */
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.STORAGE) {
        @Override boolean ready(long due) { return !closed && (!views.isEmpty() || endingDue(due)); }

        @Override boolean pending() { return !closed && (!views.isEmpty() || !endings.isEmpty()); }

        @Override int run(long due) {
            if (endingDue(due)) {
                Ending ending = endings.poll();
                if (byPlayer.get(ending.opening().playerId) == ending.opening()) end(ending.opening(), ending.cause());
            } else show(views.poll());
            return 1;
        }
    };

    private record Ending(Opening opening, End cause, long window) {}

    ContentFurnitureStorage(ContentFurnitureRuntime furniture, ContentFurnitureInteractions interactions, ActiveContentRuntime content,
                            ContentBlockBudget budget, ContentBackpackStateStore store, ContentContainerSessions sessions,
                            BooleanSupplier serverThread, Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.interactions = Objects.requireNonNull(interactions, "interactions");
        this.content = Objects.requireNonNull(content, "content");
        this.budget = Objects.requireNonNull(budget, "budget");
        this.store = store;
        this.sessions = Objects.requireNonNull(sessions, "sessions");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.logger = Objects.requireNonNull(logger, "logger");
        budget.add(lane);
    }

    /** Told once per session or reservation that ends, with why; diagnostics and tests. */
    void onEnded(BiConsumer<UUID, End> listener) { this.ends = Objects.requireNonNull(listener, "listener"); }

    /** The player viewing (or about to view) this instance's container. */
    Optional<UUID> viewer(UUID instanceId) {
        Opening opening = byInstance.get(instanceId);
        return opening == null ? Optional.empty() : Optional.of(opening.playerId);
    }

    /** Whether a player has this instance's container open now (a reservation whose view has not opened is not). */
    boolean viewing(UUID instanceId) {
        Opening opening = byInstance.get(instanceId);
        return opening != null && opening.open;
    }

    int open() { return (int) byPlayer.values().stream().filter(opening -> opening.open).count(); }

    int reserved() { return byPlayer.size() - open(); }

    /** What the store can say of an instance's container without opening it; status and tests. */
    ContentBackpackStateStore.Condition condition(UUID instanceId) {
        return store == null ? ContentBackpackStateStore.Condition.EMPTY : store.condition(instanceId);
    }

    // ---- Asking for the container.

    /** An admitted click whose state, after its transition, allows storage ({@link ContentFurnitureStates#admitted}): {@code record}
     * is the instance as it is now. Told only what the player can act on: someone else inside, quarantined, not saving, removed. */
    void clicked(ContentFurnitureInteractions.Admission admission, ContentFurnitureInstance record, Player player) {
        if (closed || admission.origin() == Origin.REQUEST) return;
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || !offered(record, profile) || byPlayer.containsKey(player.getUniqueId())) return;
        Refusal refusal = availability(record, player);
        if (refusal == null) refusal = reserve(record, player, admission.interactionId()).refusal();
        if (refusal != null && refusal.tell() != null) player.sendActionBar(ContentFurnitureFeedback.storage(refusal.tell()));
    }

    /** A container to offer: the profile declares one, or one is still kept for the instance (a profile that dropped it). */
    private boolean offered(ContentFurnitureInstance record, ContentFurnitureProfile profile) {
        if (profile.capacity() > 0) return true;
        var condition = condition(record.instanceId());
        return condition == ContentBackpackStateStore.Condition.HOLDS || condition == ContentBackpackStateStore.Condition.QUARANTINED
            || condition == ContentBackpackStateStore.Condition.FAILING;
    }

    @Override public EffectOperation<Opened> open(Request request) {
        Objects.requireNonNull(request, "request");
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Furniture storage requires the server thread");
        try {
            return openNow(request);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture storage request failed", failure);
            return done(Opened.refused(AbilityOutcome.FAILED, "the server failed while opening the storage"));
        }
    }

    private EffectOperation<Opened> openNow(Request request) {
        if (closed) return done(Opened.refused(AbilityOutcome.CANCELLED, "Content stopped"));
        ContentFurnitureInstance record = furniture.instance(request.instanceId()).orElse(null);
        if (record == null || !record.itemKey().equals(request.item().key()))
            return done(Opened.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "no furniture of that Item has that instance id"));
        Player player = Bukkit.getPlayer(request.playerId());
        if (player == null || !player.isOnline()) return done(Opened.refused(AbilityOutcome.STALE, "the player is not online"));
        EffectOperation<Opened> held = held(player, record);
        if (held != null) return held;
        Refusal unavailable = availability(record, player);
        if (unavailable != null) return done(unavailable.opened());
        // The same admission as a click: usable, reach, access, then protection through a real preflight.
        var admitted = interactions.admitRequest(new FurnitureInteractionContract.Request(request.playerId(), request.instanceId(),
            request.item()));
        if (admitted.outcome() != AbilityOutcome.APPLIED) return done(Opened.refused(admitted.outcome(), admitted.detail()));
        // A listener may have opened this container, removed the instance or stopped Content while protection decided.
        if (closed) return done(Opened.refused(AbilityOutcome.CANCELLED, "Content stopped"));
        held = held(player, record);
        if (held != null) return held;
        ContentFurnitureInstance current = furniture.cached(record.instanceId());
        if (current == null || !furniture.usable(current.instanceId()))
            return done(Opened.refused(AbilityOutcome.STALE, "the furniture changed while protection decided"));
        unavailable = availability(current, player);
        if (unavailable != null) return done(unavailable.opened());
        Reserved reserved = reserve(current, player, admitted.interactionId().orElseThrow());
        return reserved.opening() != null ? operation(reserved.opening()) : done(reserved.refusal().opened());
    }

    /** The player's reservation or view of this container (the same one, at most once), a refusal for another, null for none. */
    private EffectOperation<Opened> held(Player player, ContentFurnitureInstance record) {
        Opening opening = byPlayer.get(player.getUniqueId());
        if (opening == null) return null;
        if (!opening.instanceId.equals(record.instanceId()))
            return done(Opened.refused(AbilityOutcome.DENIED, "the player has another container open"));
        return operation(opening);
    }

    /** Null when the player may reserve the instance's container now; the reason otherwise. */
    private Refusal availability(ContentFurnitureInstance record, Player player) {
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its Item is no longer furniture", null);
        if (!ContentFurnitureStates.allowsStorage(profile, record))
            return new Refusal(AbilityOutcome.DENIED, "the furniture's current state keeps its storage closed", null);
        if (store == null) return new Refusal(AbilityOutcome.FAILED, "no container store is attached", null);
        UUID id = record.instanceId();
        if (furniture.removalPending(id)) return new Refusal(AbilityOutcome.DENIED, "the furniture is being removed", Tell.REMOVING);
        var condition = store.condition(id);
        switch (condition) {
            case UNAVAILABLE -> { return new Refusal(AbilityOutcome.FAILED, "the container store is not ready", Tell.STARTING); }
            case QUARANTINED -> {
                return new Refusal(AbilityOutcome.DENIED, "the storage is quarantined; its contents are kept as evidence", Tell.QUARANTINED);
            }
            case FAILING -> {
                retry(id);
                return new Refusal(AbilityOutcome.FAILED, "the storage is not saving; its contents are kept in memory", Tell.FAILING);
            }
            default -> { }
        }
        if (profile.capacity() == 0 && condition != ContentBackpackStateStore.Condition.HOLDS)
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no storage", null);
        ContentContainerSessions.Owner owner = ContentContainerSessions.Owner.furniture(id);
        UUID holder = sessions.holder(owner);
        if (holder != null && !holder.equals(player.getUniqueId()))
            return new Refusal(AbilityOutcome.DENIED, "someone else is using this storage", Tell.IN_USE);
        ContentContainerSessions.Session other = sessions.of(player.getUniqueId());
        if (other != null && !other.owner().equals(owner))
            return new Refusal(AbilityOutcome.DENIED, "the player has another container open", null);
        return null;
    }

    /** Reserves the container: its view from the stored contents, its session, its marker; nothing moves until the view opens. */
    private Reserved reserve(ContentFurnitureInstance record, Player player, UUID interactionId) {
        UUID id = record.instanceId();
        ContentFurnitureProfile profile = furniture.profileOf(record);
        ContentBackpackStateStore.BackpackState state;
        try {
            state = store.load(id);
        } catch (ContentBackpackConflict quarantined) {
            return Reserved.refused(AbilityOutcome.DENIED, "the storage is quarantined; its contents are kept as evidence", Tell.QUARANTINED);
        } catch (ContentBackpackStoreUnavailable unavailable) {
            return Reserved.refused(AbilityOutcome.FAILED, "the container store is " + unavailable.reason().name().toLowerCase(
                java.util.Locale.ROOT), unavailable.reason() == ContentBackpackStoreUnavailable.Reason.FAILING ? Tell.FAILING : Tell.STARTING);
        }
        // A container id written by another Item (a forged backpack identity) is never opened as this furniture's.
        if (state != null && !state.itemKey().equals(record.itemKey()))
            return Reserved.refused(AbilityOutcome.DENIED, "this container belongs to other Content", Tell.OTHER_CONTENT);
        ItemStack[] contents = state == null ? new ItemStack[0] : state.contents();
        int capacity = profile.capacity();
        int size = viewSize(capacity, contents);
        if (size == 0) return Reserved.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture has no storage", null);
        Inventory inventory = Bukkit.createInventory(null, size, title(record));
        for (int slot = 0; slot < Math.min(contents.length, size); slot++) {
            if (contents[slot] != null) inventory.setItem(slot, contents[slot].clone());
        }
        ContentContainerSessions.Session session = new ContentContainerSessions.Session(ContentContainerSessions.Owner.furniture(id),
            record.itemKey(), inventory, player.getUniqueId(), state == null ? 0L : state.revision(), -1, this::backpack, capacity);
        if (!sessions.open(session)) return Reserved.refused(AbilityOutcome.DENIED, "someone else is using this storage", Tell.IN_USE);
        Opening opening = new Opening(player.getUniqueId(), record, interactionId, session, content.generation(), capacity);
        byPlayer.put(opening.playerId, opening);
        byInstance.put(id, opening);
        // Off the server thread; its result comes back on a later task, never inside the click that asked for it.
        CompletableFuture<Void> marked;
        try {
            marked = store.markDirty(id, record.itemKey(), player.getUniqueId(), session.revision()).toCompletableFuture();
        } catch (RuntimeException failure) {
            marked = CompletableFuture.failedFuture(failure);
        }
        furniture.whenDone(marked, (ignored, error) -> marked(opening, error));
        return new Reserved(opening, null);
    }

    /** The smallest whole-row view showing every item held and at least the capacity: a shrunk profile never cuts anything off. */
    static int viewSize(int capacity, ItemStack[] contents) {
        int last = -1;
        for (int slot = 0; slot < contents.length; slot++) {
            ItemStack item = contents[slot];
            if (item != null && !item.getType().isAir() && item.getAmount() > 0) last = slot;
        }
        int held = (last + ContentFurnitureProfile.STORAGE_ROW_SLOTS) / ContentFurnitureProfile.STORAGE_ROW_SLOTS
            * ContentFurnitureProfile.STORAGE_ROW_SLOTS;
        return Math.min(FurnitureStorageContract.MAX_SLOTS, Math.max(capacity, held));
    }

    private void marked(Opening opening, Throwable error) {
        if (byPlayer.get(opening.playerId) != opening || opening.open) return;
        if (closed) {
            abandon(opening, End.STOPPED, AbilityOutcome.CANCELLED, "Content stopped");
            return;
        }
        if (error != null) {
            abandon(opening, End.FAILED, AbilityOutcome.FAILED, "the storage could not be prepared");
            Player player = Bukkit.getPlayer(opening.playerId);
            if (player != null) player.sendActionBar(ContentFurnitureFeedback.storage(Tell.UNPREPARED));
            return;
        }
        views.add(opening);
        budget.offer(lane);
    }

    // ---- The view, one budget unit.

    private void show(Opening opening) {
        if (opening == null || closed || byPlayer.get(opening.playerId) != opening || opening.open) return;
        Player player = Bukkit.getPlayer(opening.playerId);
        String stale = stale(opening, player);
        if (stale != null) {
            abandon(opening, End.STALE, AbilityOutcome.STALE, stale);
            return;
        }
        Inventory inventory = opening.session.inventory();
        InventoryView view;
        try {
            view = player.openInventory(inventory);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture container's view could not be opened; its reservation is released", failure);
            abandon(opening, End.FAILED, AbilityOutcome.FAILED, "the server failed while opening the view");
            return;
        }
        // A listener may have ended the reservation while the view opened: no view stays open without its session.
        if (byPlayer.get(opening.playerId) != opening) {
            if (inventory.equals(player.getOpenInventory().getTopInventory())) player.closeInventory();
            return;
        }
        if (view == null || !inventory.equals(view.getTopInventory())) {
            abandon(opening, End.REFUSED, AbilityOutcome.DENIED, "the view was refused");
            return;
        }
        sessions.opened(opening.session);
        opening.open = true;
        // The lid opens with the view, as a vanilla chest's does (ADR-0142).
        furniture.showStorage(opening.instanceId, true);
        opening.completion.complete(new Opened(AbilityOutcome.APPLIED, Optional.of(opening.furniture), Optional.of(opening.interactionId),
            OptionalInt.of(inventory.getSize()), OptionalInt.of(opening.session.accepts()), "opened"));
    }

    /** Null when the reservation can still open: the same plan and capacity, a usable instance, the player there and in reach. */
    private String stale(Opening opening, Player player) {
        if (content.generation() != opening.generation) return "Content's plan changed before the view opened";
        ContentFurnitureInstance record = furniture.cached(opening.instanceId);
        if (record == null || !furniture.usable(record.instanceId())) return "the furniture is no longer usable";
        if (furniture.removalPending(record.instanceId())) return "the furniture is being removed";
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null || profile.capacity() != opening.capacity) return "the furniture's storage changed";
        if (!ContentFurnitureStates.allowsStorage(profile, record)) return "the furniture's state closed its storage";
        if (player == null || !player.isOnline() || player.isDead()) return "the player is not online";
        if (!player.getWorld().getUID().equals(record.anchor().worldId())) return "the player is in another world";
        if (player.getGameMode() == GameMode.SPECTATOR) return "a spectator does not open storage";
        double reach = player.getGameMode() == GameMode.CREATIVE ? ContentFurnitureInteractions.CREATIVE_REACH
            : ContentFurnitureInteractions.REACH;
        Location eye = player.getEyeLocation();
        if (furniture.parts(record).stream().noneMatch(part -> ContentFurnitureInteractions.distance(eye, part) <= reach))
            return "the storage is out of reach";
        if (sessions.of(player.getUniqueId()) != opening.session) return "the reservation was replaced";
        return null;
    }

    // ---- Clicks in a view.

    /** {@code HIGHEST}: a backpack never enters a furniture container, and a slot beyond its capacity only gives items back. */
    void clicked(InventoryClickEvent event) {
        ContentContainerSessions.Session session = session(event.getWhoClicked(), event.getView());
        if (session == null) return;
        HumanEntity who = event.getWhoClicked();
        ItemStack hotbar = event.getHotbarButton() < 0 ? null : who.getInventory().getItem(event.getHotbarButton());
        ItemStack offhand = event.getClick() == ClickType.SWAP_OFFHAND ? who.getInventory().getItemInOffHand() : null;
        if (session.refuses(event.getCursor()) || session.refuses(event.getCurrentItem()) || session.refuses(hotbar)
            || session.refuses(offhand)) {
            event.setCancelled(true);
            who.sendMessage(ContentFurnitureFeedback.backpackInStorage());
            return;
        }
        if (beyondCapacity(event, session, event.getClick() == ClickType.SWAP_OFFHAND ? offhand : hotbar)) {
            event.setCancelled(true);
            who.sendMessage(ContentFurnitureFeedback.beyondCapacity());
        }
    }

    /**
     * Whether a click would put something beyond the capacity: from the player's side a shift-click may merge there, so it is
     * refused while such rows exist; on such a slot only taking out is allowed, and any other action (a future one too) is refused.
     */
    static boolean beyondCapacity(InventoryClickEvent event, ContentContainerSessions.Session session, ItemStack swapped) {
        int size = session.inventory().getSize();
        if (session.accepts() >= size) return false;
        int raw = event.getRawSlot();
        if (raw < 0 || raw >= size) return event.getAction() == InventoryAction.MOVE_TO_OTHER_INVENTORY;
        if (raw < session.accepts()) return false;
        String action = event.getAction().name();
        if (SWAPS.contains(action)) return swapped != null && !swapped.getType().isAir();
        return !GIVES_BACK.contains(action);
    }

    void dragged(InventoryDragEvent event) {
        ContentContainerSessions.Session session = session(event.getWhoClicked(), event.getView());
        if (session == null) return;
        int size = session.inventory().getSize();
        boolean enters = event.getRawSlots().stream().anyMatch(slot -> slot < size);
        if (enters && event.getNewItems().values().stream().anyMatch(session::refuses)) {
            event.setCancelled(true);
            event.getWhoClicked().sendMessage(ContentFurnitureFeedback.backpackInStorage());
        } else if (event.getRawSlots().stream().anyMatch(slot -> slot >= session.accepts() && slot < size)) {
            event.setCancelled(true);
            event.getWhoClicked().sendMessage(ContentFurnitureFeedback.beyondCapacity());
        }
    }

    /** {@code MONITOR}: a click or drag that stood changed the view, so a transfer decided before it is stale. */
    void settled(HumanEntity who, InventoryView view) {
        if (session(who, view) != null) sessions.changed(who.getUniqueId());
    }

    /** A hopper cannot address a view (it has no holder); the guard keeps it so if views ever get one. */
    void moved(InventoryMoveItemEvent event) {
        for (Opening opening : byPlayer.values()) {
            Inventory inventory = opening.session.inventory();
            if (inventory.equals(event.getSource()) || inventory.equals(event.getDestination())) {
                event.setCancelled(true);
                return;
            }
        }
    }

    private ContentContainerSessions.Session session(HumanEntity who, InventoryView view) {
        ContentContainerSessions.Session session = sessions.of(who.getUniqueId(), ContentContainerSessions.Kind.FURNITURE);
        return session != null && session.inventory().equals(view.getTopInventory()) ? session : null;
    }

    // ---- Ending a session.

    /** The player closed the view themselves. */
    void viewClosed(HumanEntity who, InventoryView view) {
        Opening opening = byPlayer.get(who.getUniqueId());
        if (opening == null || opening == closing || !opening.open || !opening.session.inventory().equals(view.getTopInventory())) return;
        save(opening, End.CLOSED);
    }

    void quit(Player player) { end(player, End.LOGGED_OUT); }

    void died(Player player) { end(player, End.DIED); }

    void changedWorld(Player player) { end(player, End.CHANGED_WORLD); }

    private void end(Player player, End cause) {
        Opening opening = byPlayer.get(player.getUniqueId());
        if (opening != null) end(opening, cause);
    }

    /** The instance stopped being usable: its container's session ends, saved (an unload's open view from a later tick). */
    void closed(ContentFurnitureInstance instance, ContentFurnitureRuntime.Closure closure) {
        Opening opening = byInstance.get(instance.instanceId());
        if (opening == null) return;
        if (closure == ContentFurnitureRuntime.Closure.UNLOADED) {
            endLater(opening, End.UNLOADED);
            return;
        }
        end(opening, switch (closure) {
            case UNLOADED -> End.UNLOADED;
            case CONFLICTED -> End.CONFLICTED;
            case REMOVED -> End.REMOVED;
            case STOPPED -> End.STOPPED;
        });
    }

    /** The instance entered a state that closes its storage (a click's commit, or a write taken back): its session ends, saved. */
    void closedByState(ContentFurnitureInstance instance) {
        Opening opening = byInstance.get(instance.instanceId());
        if (opening != null) endLater(opening, End.STATE);
    }

    /** Inside an event: a reservation not open yet is released now; an open view closes, saved, from a later {@code STORAGE} unit. */
    private void endLater(Opening opening, End cause) {
        if (!opening.open) {
            save(opening, cause);
            return;
        }
        endings.add(new Ending(opening, cause, budget.window()));
        budget.wake();
    }

    /** Whether one of the player's views is waiting to end: a seat's put-down, a teleport, waits for it. */
    boolean ending(UUID playerId) {
        Opening current = byPlayer.get(playerId);
        for (Ending ending : endings) if (ending.opening() == current) return true;
        return false;
    }

    private boolean endingDue(long due) { return !endings.isEmpty() && endings.peek().window() < due; }

    /** A new plan was published: every session opened under an earlier plan ends, saved, as a replaced backpack deployment's do. */
    void afterPublication() {
        var generation = content.generation();
        for (Opening opening : List.copyOf(byPlayer.values())) if (opening.generation != generation) end(opening, End.RETIRED);
    }

    /**
     * Before a removal changes anything: {@code CLEAR} only for an empty container with nothing waiting for disk. An open session is
     * closed and saved first ({@code WAIT}); holding anything, quarantined, failing or unreadable refuses the removal.
     */
    Gate removable(ContentFurnitureInstance record) {
        if (store == null) return Gate.CLEAR;
        Opening opening = byInstance.get(record.instanceId());
        if (opening != null) {
            end(opening, End.DRAINED);
            return Gate.WAIT;
        }
        return switch (store.condition(record.instanceId())) {
            case EMPTY -> Gate.CLEAR;
            case SAVING -> Gate.WAIT;
            case HOLDS -> Gate.HOLDS;
            case QUARANTINED -> Gate.QUARANTINED;
            case FAILING -> {
                retry(record.instanceId());
                yield Gate.FAILING;
            }
            case UNAVAILABLE -> Gate.UNAVAILABLE;
        };
    }

    /** Asking the store for a container whose writes spent their attempts schedules one more, as a backpack's open does. */
    private void retry(UUID id) {
        try {
            store.load(id);
        } catch (RuntimeException expected) {
            // Refused while failing, by design: the attempt it scheduled lands, or the container stays failing and reported.
        }
    }

    /** The removal landed: the empty container's record goes too. A container that holds anything is never touched. */
    void removed(ContentFurnitureInstance record) {
        if (store != null) store.discardEmpty(record.instanceId());
    }

    /** Closes the view (its close event is Content's own), then saves; a reservation not open yet is released instead. */
    private void end(Opening opening, End cause) {
        Player player = Bukkit.getPlayer(opening.playerId);
        if (opening.open && player != null && opening.session.inventory().equals(player.getOpenInventory().getTopInventory())) {
            closing = opening;
            try {
                player.closeInventory();
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "A furniture container's view could not be closed; its contents are saved as they are", failure);
            } finally {
                closing = null;
            }
        }
        save(opening, cause);
    }

    /** Saves what the view holds and forgets the session; a store that refuses the save leaves it held so a later end retries. */
    private void save(Opening opening, End cause) {
        if (byPlayer.get(opening.playerId) != opening) return;
        if (!opening.open) {
            abandon(opening, cause, cause == End.STOPPED ? AbilityOutcome.CANCELLED : AbilityOutcome.STALE,
                "the storage closed before its view opened");
            return;
        }
        // Every path here comes after the view closed (the player's own close, or end() closing it): so does the lid, even when
        // the save below is refused and the session stays held for a later retry (ADR-0142).
        furniture.showStorage(opening.instanceId, false);
        ContentContainerSessions.Session session = opening.session;
        long revision;
        try {
            revision = store.save(opening.instanceId, session.itemKey(), copy(session.inventory().getContents()),
                opening.capacity / ContentFurnitureProfile.STORAGE_ROW_SLOTS);
        } catch (RuntimeException refused) {
            logger.log(Level.WARNING, "A furniture container could not be saved; its session stays held until a later close saves it",
                refused);
            return;
        }
        // The marker stays until this write is on disk: a crash before then quarantines the container at the next start.
        store.clearDirtyWhenDurable(opening.instanceId, revision);
        sessions.forget(opening.playerId);
        forget(opening);
        ended(opening, cause);
    }

    /** A reservation whose view never opened: nothing could have moved, so its marker is released without a save. */
    private void abandon(Opening opening, End cause, AbilityOutcome outcome, String detail) {
        if (byPlayer.get(opening.playerId) != opening) return;
        forget(opening);
        // Only while the authority still holds it: a marker a newer session of the container took over is that session's.
        if (sessions.of(opening.playerId) == opening.session) {
            sessions.forget(opening.playerId);
            store.abandonDirty(opening.instanceId);
        }
        opening.completion.complete(Opened.refused(outcome, detail));
        ended(opening, cause);
    }

    private void forget(Opening opening) {
        byPlayer.remove(opening.playerId, opening);
        byInstance.remove(opening.instanceId, opening);
        views.remove(opening);
    }

    private void ended(Opening opening, End cause) {
        if (!opening.completion.isDone()) opening.completion.complete(Opened.refused(AbilityOutcome.STALE, "the storage closed"));
        try {
            ends.accept(opening.playerId, cause);
        } catch (RuntimeException ignored) {
            // A diagnostic observer cannot change how a session ended.
        }
    }

    // ---- Helpers.

    /** A backpack, opened or not: its stack carries a container, or its Item is a backpack in the active plan. */
    private boolean backpack(ItemStack stack) {
        if (BukkitBackpackMechanicListener.carriesContainer(stack)) return true;
        String key = content.itemKey(stack);
        return key != null && content.generation().plan().capability(key, ContentPlan.BackpackCapability.class).isPresent();
    }

    private Component title(ContentFurnitureInstance record) {
        ContentPlan.ItemDefinition definition = content.generation().plan().items().get(record.itemKey());
        return definition == null ? Component.text("Storage") : MINI_MESSAGE.deserialize(definition.presentation().name());
    }

    private static ItemStack[] copy(ItemStack[] contents) {
        ItemStack[] copy = new ItemStack[contents.length];
        for (int index = 0; index < contents.length; index++) copy[index] = contents[index] == null ? null : contents[index].clone();
        return copy;
    }

    private static EffectOperation<Opened> done(Opened opened) {
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(opened));
    }

    private static EffectOperation<Opened> operation(Opening opening) {
        return new EffectOperation<>(UUID.randomUUID(), opening.completion);
    }

    /** Stops: every view closes and is saved, every reservation is cancelled; nothing opens again. */
    @Override public void close() {
        if (closed) return;
        for (Opening opening : List.copyOf(byPlayer.values())) end(opening, End.STOPPED);
        closed = true;
        views.clear();
        endings.clear();
    }
}
