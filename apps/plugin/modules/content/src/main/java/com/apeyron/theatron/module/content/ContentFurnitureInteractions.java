package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ContentInteractionPreflight;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Hand;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Interaction;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.content.FurnitureInteractionContract;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.block.Block;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.util.BoundingBox;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.IntSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Admission of players' interactions with placed furniture, and {@code theatron:furniture-interactions}. Server thread. A right
 * click on an owned hitbox ({@code PlayerInteractEntityEvent}) or on an instance's own barrier ({@code PlayerInteractEvent}) is
 * decided at {@code HIGHEST}: a click protection already refused is left as it is; a usable instance, a player who is not a
 * spectator, within reach of the part clicked and meeting the profile's access conditions is admitted, anything else is refused
 * (the click denied). At {@code MONITOR} an admitted click that no later plugin refused becomes one interaction and one
 * {@code INTERACTED}. An Extension's request is decided the same way, with a real preflight event standing in for the click.
 * One player's clicks on one instance within a tick (Paper's main- and off-hand events) are one interaction.
 */
final class ContentFurnitureInteractions implements FurnitureInteractionContract, AutoCloseable {
    /** Reach from the eyes to the part used: Paper's entity interaction range (3) and its tolerance (3); creative has 5 and 3. */
    static final double REACH = 6.0;
    static final double CREATIVE_REACH = 8.0;

    /** One admitted interaction: the session seats and storage attach to. */
    record Admission(UUID interactionId, ContentFurnitureInstance instance, UUID playerId, Origin origin, Hand hand, boolean sneaking) {}

    /** Told once per admitted interaction, before its occurrence is delivered. */
    interface AdmissionHook {
        void admitted(Admission admission);
    }

    private record Refusal(AbilityOutcome outcome, String detail) {
        Admitted admitted() { return Admitted.refused(outcome, detail); }
    }

    /** A click admitted at {@code HIGHEST}, reported at {@code MONITOR} if it is still the event being raised. */
    private record Pending(Event event, ContentFurnitureInstance instance, ActiveContentRuntime.Generation generation, Origin origin,
                           Hand hand, boolean sneaking) {}

    /** No handler list of its own: every {@code PlayerInteractEntityEvent} listener, protection's included, sees it. */
    static final class Preflight extends PlayerInteractEntityEvent implements ContentInteractionPreflight {
        Preflight(Player player, Entity hitbox) { super(player, hitbox, EquipmentSlot.HAND); }
    }

    private final ContentFurnitureRuntime furniture;
    private final ContentFurnitureEvents events;
    private final ActiveContentRuntime content;
    private final BooleanSupplier serverThread;
    private final IntSupplier tick;
    private final Logger logger;
    private final List<AdmissionHook> hooks = new ArrayList<>();
    /** Per player, this tick's interaction: a repeat on the same instance is the same one. */
    private final Map<UUID, Admission> admitted = new HashMap<>();
    private int admittedTick = Integer.MIN_VALUE;
    private Pending pending;
    private RegionReadContract regions;
    private boolean closed;

    ContentFurnitureInteractions(ContentFurnitureRuntime furniture, ContentFurnitureEvents events, ActiveContentRuntime content,
                                 BooleanSupplier serverThread, IntSupplier tick, Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.events = Objects.requireNonNull(events, "events");
        this.content = Objects.requireNonNull(content, "content");
        this.serverThread = Objects.requireNonNull(serverThread, "serverThread");
        this.tick = Objects.requireNonNull(tick, "tick");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    /** Regions' reads for a profile's region condition; none refuses every instance that names one. */
    void bindRegions(RegionReadContract regions) { this.regions = regions; }

    Registration onAdmitted(AdmissionHook hook) {
        Objects.requireNonNull(hook, "hook");
        hooks.add(hook);
        return () -> hooks.remove(hook);
    }

    // ---- Clicks.

    /** {@code HIGHEST}: a right click on an entity; only an owned hitbox's is decided here. */
    void clickedEntity(PlayerInteractEntityEvent event) {
        if (event instanceof ContentInteractionPreflight) return;
        pending = null;
        ContentFurnitureInstance record = closed ? null : furniture.owning(event.getRightClicked());
        if (record == null) return;
        Player player = event.getPlayer();
        if (repeated(player, record) || event.isCancelled()) return;
        BoundingBox part = furniture.hitbox(record, event.getRightClicked().getUniqueId());
        Refusal refused = refusal(player, record, part == null ? furniture.parts(record) : List.of(part));
        if (refused != null) {
            event.setCancelled(true);
            return;
        }
        pending = new Pending(event, record, content.generation(), Origin.HITBOX, hand(event.getHand()), player.isSneaking());
    }

    /**
     * {@code HIGHEST}: a right click on an instance's own barrier is its use (as a container's), unless the player sneaks with an
     * item in hand, which places against it as against any block. True when the click is the furniture's: the held item never
     * acts on it and nothing places against it.
     */
    boolean clickedBarrier(PlayerInteractEvent event) {
        if (closed || event.getAction() != Action.RIGHT_CLICK_BLOCK || event.getClickedBlock() == null || event.getHand() == null)
            return false;
        Block clicked = event.getClickedBlock();
        ContentFurnitureInstance record = furniture.blockingOwner(clicked);
        if (record == null) return false;
        Player player = event.getPlayer();
        if (player.isSneaking() && (held(player.getInventory().getItemInMainHand()) || held(player.getInventory().getItemInOffHand())))
            return false;
        pending = null;
        event.setUseItemInHand(Event.Result.DENY);
        // Protection's answer, read before Content changes the event; a repeat of this tick's click is the same interaction.
        if (repeated(player, record) || event.useInteractedBlock() == Event.Result.DENY) return true;
        Refusal refused = refusal(player, record, List.of(BoundingBox.of(clicked)));
        if (refused != null) {
            event.setUseInteractedBlock(Event.Result.DENY);
            return true;
        }
        pending = new Pending(event, record, content.generation(), Origin.BARRIER, hand(event.getHand()), player.isSneaking());
        return true;
    }

    /** {@code MONITOR}: every plugin has decided; a barrier click a later plugin denied is no interaction. */
    void observed(PlayerInteractEvent event) {
        Pending admittedClick = take(event);
        if (admittedClick != null && event.useInteractedBlock() != Event.Result.DENY) commit(admittedClick, event.getPlayer());
    }

    /** {@code MONITOR}: a hitbox click a later plugin cancelled is no interaction. */
    void observed(PlayerInteractEntityEvent event) {
        if (event instanceof ContentInteractionPreflight) return;
        Pending admittedClick = take(event);
        if (admittedClick != null && !event.isCancelled()) commit(admittedClick, event.getPlayer());
    }

    private Pending take(Event event) {
        Pending admittedClick = pending;
        if (admittedClick == null || admittedClick.event() != event) return null;
        pending = null;
        return admittedClick;
    }

    private void commit(Pending click, Player player) {
        ContentFurnitureInstance record = click.instance();
        if (closed || content.generation() != click.generation() || furniture.cached(record.instanceId()) != record
            || !furniture.usable(record.instanceId()) || repeated(player, record)) return;
        admit(record, player, click.origin(), click.hand(), click.sneaking(), click.generation());
    }

    // ---- Extension requests.

    /** An Extension's own interaction: refused while the instance's state switches interaction off. */
    @Override public EffectOperation<Admitted> admit(Request request) {
        return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(admitRequest(request, true)));
    }

    /** The same decision for a module caller (a seat or storage request, gated by its own switch), completed inside the call. */
    Admitted admitRequest(Request request) { return admitRequest(request, false); }

    private Admitted admitRequest(Request request, boolean interaction) {
        Objects.requireNonNull(request, "request");
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Furniture interactions require the server thread");
        try {
            return admitNow(request, interaction);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A furniture interaction request failed", failure);
            return Admitted.refused(AbilityOutcome.FAILED, "the server failed while admitting the interaction");
        }
    }

    private Admitted admitNow(Request request, boolean interaction) {
        if (closed) return Admitted.refused(AbilityOutcome.CANCELLED, "Content stopped");
        ContentFurnitureInstance record = furniture.instance(request.instanceId()).orElse(null);
        if (record == null || !record.itemKey().equals(request.item().key()))
            return Admitted.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "no furniture of that Item has that instance id");
        Player player = Bukkit.getPlayer(request.playerId());
        Refusal refused = refusal(player, record, furniture.parts(record));
        if (refused != null) return refused.admitted();
        if (interaction && !ContentFurnitureStates.allowsInteraction(furniture.profileOf(record), record))
            return Admitted.refused(AbilityOutcome.DENIED, "the furniture's current state refuses interaction");
        Admission earlier = earlier(player, record);
        if (earlier != null) return applied(earlier);
        Entity hitbox = furniture.hitboxEntity(record);
        if (hitbox == null) return Admitted.refused(AbilityOutcome.STALE, "the furniture has no hitbox standing");
        var generation = content.generation();
        // Protection first, as the player: the interaction the request stands for.
        Preflight ask = new Preflight(player, hitbox);
        Bukkit.getPluginManager().callEvent(ask);
        if (ask.isCancelled()) return Admitted.refused(AbilityOutcome.DENIED, "protection refused the interaction");
        // A listener may have changed the player, the instance or the plan while protection decided.
        if (closed || content.generation() != generation || furniture.cached(record.instanceId()) != record)
            return Admitted.refused(AbilityOutcome.STALE, "the furniture changed while protection decided");
        refused = refusal(player, record, furniture.parts(record));
        if (refused != null) return refused.admitted();
        if (interaction && !ContentFurnitureStates.allowsInteraction(furniture.profileOf(record), record))
            return Admitted.refused(AbilityOutcome.DENIED, "the furniture's current state refuses interaction");
        return applied(admit(record, player, Origin.REQUEST, Hand.MAIN, player.isSneaking(), generation));
    }

    private static Admitted applied(Admission admission) {
        return new Admitted(AbilityOutcome.APPLIED, Optional.of(ContentFurnitureEvents.reference(admission.instance())),
            Optional.of(admission.interactionId()), "admitted");
    }

    // ---- The one decision.

    /** Null when the player may use the instance now; the reason otherwise. Protection is the caller's event. */
    private Refusal refusal(Player player, ContentFurnitureInstance record, List<BoundingBox> parts) {
        if (!furniture.usable(record.instanceId()))
            return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "the furniture is not usable (pending, being removed, suspended,"
                + " conflicted, quarantined or not loaded)");
        ContentFurnitureProfile profile = furniture.profileOf(record);
        if (profile == null) return new Refusal(AbilityOutcome.NO_ELIGIBLE_TARGET, "its Item is no longer furniture");
        if (player == null || !player.isOnline() || player.isDead())
            return new Refusal(AbilityOutcome.STALE, "the player is not online");
        if (!player.getWorld().getUID().equals(record.anchor().worldId()))
            return new Refusal(AbilityOutcome.STALE, "the player is in another world");
        if (player.getGameMode() == GameMode.SPECTATOR) return new Refusal(AbilityOutcome.DENIED, "a spectator does not interact");
        double reach = player.getGameMode() == GameMode.CREATIVE ? CREATIVE_REACH : REACH;
        Location eye = player.getEyeLocation();
        if (parts.stream().noneMatch(part -> distance(eye, part) <= reach))
            return new Refusal(AbilityOutcome.DENIED, "the furniture is out of reach");
        ContentFurnitureProfile.Access access = profile.access();
        if (access.permission().isPresent() && !player.hasPermission(access.permission().get()))
            return new Refusal(AbilityOutcome.DENIED, "the player lacks the permission " + access.permission().get());
        if (access.region().isPresent()) {
            RegionReadContract reads = regions;
            if (reads == null) return new Refusal(AbilityOutcome.DENIED, "Regions is not available to check the access region");
            Location at = player.getLocation();
            try {
                if (!reads.contains(new RuntimeResourceReference(RegionReadContract.REGION_KIND, access.region().get()),
                    new BlockPosition(at.getWorld().getUID(), at.getBlockX(), at.getBlockY(), at.getBlockZ())))
                    return new Refusal(AbilityOutcome.DENIED, "the player is outside the region " + access.region().get());
            } catch (RuntimeException unavailable) {
                return new Refusal(AbilityOutcome.DENIED, "the access region " + access.region().get() + " is not available");
            }
        }
        return null;
    }

    private Admission admit(ContentFurnitureInstance record, Player player, Origin origin, Hand hand, boolean sneaking,
                            ActiveContentRuntime.Generation generation) {
        Admission admission = new Admission(UUID.randomUUID(), record, player.getUniqueId(), origin, hand, sneaking);
        admitted.put(player.getUniqueId(), admission);
        // The state the click happened in decides whether Extensions observe it, and is the one they are told, whatever a hook
        // changes next.
        ContentFurnitureProfile.State state = ContentFurnitureStates.current(furniture.profileOf(record), record);
        boolean observed = state == null || state.interaction();
        for (AdmissionHook hook : List.copyOf(hooks)) {
            try { hook.admitted(admission); }
            catch (RuntimeException failure) { logger.log(Level.WARNING, "A furniture admission hook failed", failure); }
        }
        if (observed) {
            events.interacted(record, player.getUniqueId(), new Interaction(admission.interactionId(), origin, hand, sneaking,
                Optional.ofNullable(state).map(ContentFurnitureProfile.State::key)), generation);
        }
        return admission;
    }

    private boolean repeated(Player player, ContentFurnitureInstance record) { return earlier(player, record) != null; }

    /** This tick's interaction of the player with the instance, if one was admitted. */
    private Admission earlier(Player player, ContentFurnitureInstance record) {
        int now = tick.getAsInt();
        if (now != admittedTick) {
            admitted.clear();
            admittedTick = now;
        }
        Admission last = player == null ? null : admitted.get(player.getUniqueId());
        return last != null && last.instance().instanceId().equals(record.instanceId()) ? last : null;
    }

    private static Hand hand(EquipmentSlot slot) { return slot == EquipmentSlot.OFF_HAND ? Hand.OFF : Hand.MAIN; }

    private static boolean held(ItemStack stack) { return stack != null && !stack.getType().isAir(); }

    /** From a point to the nearest point of a box; zero inside it. */
    static double distance(Location from, BoundingBox box) {
        double dx = Math.max(Math.max(box.getMinX() - from.getX(), 0), from.getX() - box.getMaxX());
        double dy = Math.max(Math.max(box.getMinY() - from.getY(), 0), from.getY() - box.getMaxY());
        double dz = Math.max(Math.max(box.getMinZ() - from.getZ(), 0), from.getZ() - box.getMaxZ());
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    @Override public void close() {
        closed = true;
        pending = null;
        admitted.clear();
        hooks.clear();
        regions = null;
    }
}
