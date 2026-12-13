package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemExplosiveContract;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import com.apeyron.theatron.api.world.WorldExplosionContract;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldLocation;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.entity.Player;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Fireball;
import org.bukkit.entity.Projectile;
import org.bukkit.entity.WitherSkull;
import com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent;
import com.destroystokyo.paper.event.entity.EntityRemoveFromWorldEvent;
import io.papermc.paper.event.entity.EntityEquipmentChangedEvent;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.entity.EntityShootBowEvent;
import org.bukkit.event.entity.ExplosionPrimeEvent;
import org.bukkit.event.entity.ProjectileHitEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerItemConsumeEvent;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.Set;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.IntSupplier;
import java.util.function.Supplier;

/** Content-owned Item observations. All work is bounded and confined to the server thread. */
final class ItemExtensionRuntime implements ItemReadContract, ItemEventsContract, ItemInteractionContract, ItemCooldownContract, ItemProjectileContract, ItemInventoryContract, ItemChargeContract, com.apeyron.theatron.api.content.ItemExperienceContract, com.apeyron.theatron.api.content.ItemBleedContract, com.apeyron.theatron.api.content.ItemComboContract, com.apeyron.theatron.api.content.ItemThrustContract, ItemExplosiveContract, Listener, AutoCloseable, com.apeyron.theatron.api.content.ItemContainerContract, com.apeyron.theatron.api.content.ItemContainerReadContract {
    private static final int MAX_SUBSCRIPTIONS = 512;
    private static final int MAX_INTERACTIONS_PER_TICK = 256;
    private static final int MAX_DAMAGE_SOURCES = 2048;
    private static final int MAX_PLAYERS = 1024;
    private static final int MAX_GENERATED = 1024;
    private static final NamespacedKey PROJECTILE_OBSERVATION_OWNER = new NamespacedKey("theatron", "item_observation_owner");
    /** Marks an Item's explosive projectile for good: its vanilla hit and explosion never happen, even after a restart. */
    private static final NamespacedKey EXPLOSIVE = new NamespacedKey("theatron", "item_explosive");
    /** Impacts whose hits, kills and blocks are still being credited: one per terrain job at most, bounded by the job budget. */
    private static final int MAX_IMPACTS = 64;
    private final ActiveContentRuntime content;
    private final BooleanSupplier serverThread;
    private final IntSupplier tick;
    private final Consumer<Throwable> failure;
    private final ItemInteractionAdmission admission;
    private final ItemNamedCooldowns namedCooldowns;
    private final Supplier<GameplayEventSink> eventSink;
    private final String observationEpoch = UUID.randomUUID().toString();
    private long observationSequence;
    private final List<Subscription> subscriptions = new ArrayList<>();
    private final Set<Interaction> interactions = new HashSet<>();
    private final Set<Event> gameplayEvents = Collections.newSetFromMap(new IdentityHashMap<>());
    private final Map<EntityDamageEvent, Attribution> damageSources = new WeakHashMap<>();
    private final Map<Projectile, Attribution> projectileSources = new WeakHashMap<>();
    private final Map<UUID, PlayerState> players = new HashMap<>();
    private final Set<GeneratedKey> generated = new LinkedHashSet<>();
    private final Set<UUID> retiringPlayers = new HashSet<>();
    /**
     * An explosive's impact damages and breaks as its player through World, inside the frame it was generated
     * in; that frame names the projectile's attribution, so the hit, the kill and the broken block are its Item's.
     */
    private final Map<AbilityCausation, Attribution> impacts = new java.util.LinkedHashMap<>();
    private int interactionTick;
    private ActiveContentRuntime.Generation interactionGeneration;
    private boolean closed;
    private boolean retiringAll;
    private ItemProgramInvocations programs;
    private Map<UUID, PlayerState> pendingRetirement;

    ItemExtensionRuntime(ActiveContentRuntime content, BooleanSupplier serverThread,
                         IntSupplier tick, Consumer<Throwable> failure) {
        this(content, serverThread, tick, failure, () -> null);
    }

    ItemExtensionRuntime(ActiveContentRuntime content, BooleanSupplier serverThread,
                         IntSupplier tick, Consumer<Throwable> failure, Supplier<GameplayEventSink> eventSink) {
        this(content, serverThread, tick, failure, eventSink, System::currentTimeMillis);
    }

    ItemExtensionRuntime(ActiveContentRuntime content, BooleanSupplier serverThread,
                         IntSupplier tick, Consumer<Throwable> failure, Supplier<GameplayEventSink> eventSink,
                         java.util.function.LongSupplier clockMillis) {
        this.content = Objects.requireNonNull(content);
        this.serverThread = Objects.requireNonNull(serverThread);
        this.tick = Objects.requireNonNull(tick);
        this.failure = Objects.requireNonNull(failure);
        this.admission = new ItemInteractionAdmission(content, tick);
        this.namedCooldowns = new ItemNamedCooldowns(content, clockMillis, key -> {
            requireActive();
            if (retiringAll || pendingRetirement != null || retiringPlayers.contains(key.playerId()))
                throw new IllegalStateException("Item cooldown owner is retiring");
        });
        this.eventSink = Objects.requireNonNull(eventSink);
        this.equippedEffects = new ItemEquippedEffects(content, tick, failure);
        this.bleeds = new ItemBleeds(content, tick, failure);
        this.combos = new ItemCombos(content, tick, failure);
        this.thrusts = new ItemThrusts(content, tick);
        this.explosives = new ItemExplosives(failure);
        this.bedrock = new ItemBedrockBreaks(content, tick, () -> java.util.concurrent.ThreadLocalRandom.current().nextDouble(), failure);
    }

    /** Module-scoped, so a grant for an Item still worn survives a generation swap without a flicker. */
    private final ItemEquippedEffects equippedEffects;
    /** Retired with the attacker, the victim, the generation and the damage provider. */
    private final ItemBleeds bleeds;
    /** Retired with the attacker, the target, the generation and the launch provider. */
    private final ItemCombos combos;
    /** One charge per player, retired with the player's hand, life and world, and with the generation. */
    private final ItemThrusts thrusts;
    private ItemCooldownFeedback cooldownFeedback;
    /** Explosive projectiles in flight, retired with their player, the generation and World's explosions. */
    private final ItemExplosives explosives;
    /** One bedrock dig per player, retired with the player's hand, life and world, and with the generation. */
    private final ItemBedrockBreaks bedrock;

    private ContentContainerSessions containers = new ContentContainerSessions();

    /**
     * Attached by the module rather than constructed here: sessions are module-scoped so they
     * outlive any one deployment. An unattached runtime answers NO_SESSION, which is the truth.
     */
    void attachContainers(ContentContainerSessions attached) {
        this.containers = Objects.requireNonNull(attached, "container sessions");
    }

    /** Publication is a bounded swap only: the primary-thread callback must not reenter the gate. */
    void replaceContent(ContentPlan next) {
        requireActive(); Objects.requireNonNull(next, "content plan");
        if (retiringAll) throw new IllegalStateException("Content replacement is already retiring players");
        if (pendingRetirement == null) pendingRetirement = Map.copyOf(players);
        if (programs != null) programs.pause();
        players.clear(); damageSources.clear(); projectileSources.clear(); generated.clear();
        interactions.clear(); gameplayEvents.clear(); interactionGeneration = null;
        admission.reset();
        namedCooldowns.reset();
        if (cooldownFeedback != null) cooldownFeedback.close();
        bleeds.retireAll();
        combos.retireAll();
        thrusts.retireAll();
        explosives.retireAll(); impacts.clear();
        bedrock.retireAll();
        content.activate(next);
    }

    /** Runs through PreparedRuntimeMaterialization.afterPublish, outside the publication lock. */
    void afterPublication() {
        requireActive();
        if (pendingRetirement == null) return;
        finishPendingRetirement();
        if (programs != null) programs.afterPublication();
        ContentPlan next = content.snapshot();
        resetTick();
        var generation = content.generation();
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (players.size() >= MAX_PLAYERS || content.generation() != generation) break;
            PlayerState owner = playerState(player);
            if (owner == null) continue;
            for (EquipmentSlot nativeSlot : EquipmentSlot.values()) {
                var slot = equipmentSlot(nativeSlot);
                if (slot.isEmpty()) continue;
                var item = snapshot(next, player.getInventory().getItem(nativeSlot));
                owner.equipment.put(slot.get(), item);
            }
            var actionLocation = owner.location;
            owner.equipment.forEach((slot, item) -> item.ifPresent(value ->
                deliver(generation, owner, new Occurrence(Kind.EQUIP, player.getUniqueId(), value,
                    Optional.of(slot), Optional.empty(), Optional.empty(), actionLocation))));
        }
        // A diff against the new plan: retired Items lose their grants, unchanged ones keep them.
        for (Player player : Bukkit.getOnlinePlayers()) equippedEffects.sync(player);
    }

    private void finishPendingRetirement() {
        var pending = pendingRetirement;
        pendingRetirement = null;
        if (pending == null) return;
        var generation = content.generation();
        retiringAll = true;
        try {
            pending.forEach(ItemExtensionRuntime::captureRetirementLocation);
            pending.forEach((playerId, owner) -> retireCapturedEquipment(generation, playerId, owner));
        }
        finally { retiringAll = false; }
    }

    private void retireAllPlayers() {
        retiringAll = true;
        try {
            for (UUID playerId : List.copyOf(players.keySet())) retirePlayer(playerId);
        } finally {
            damageSources.clear(); projectileSources.clear(); players.clear();
            explosives.retireAll(); impacts.clear();
            retiringAll = false;
        }
    }

    @Override public Optional<Snapshot> read(UUID playerId, Hand hand) {
        requireActive(); Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(hand, "hand");
        Player player = Bukkit.getPlayer(playerId);
        if (player == null || !player.isOnline()) return Optional.empty();
        return snapshot(content.snapshot(), hand == Hand.MAIN ? player.getInventory().getItemInMainHand()
            : player.getInventory().getItemInOffHand());
    }

    void bindProgramHost(com.apeyron.theatron.api.flow.FlowInvocationContract host, com.apeyron.theatron.api.MainThread main) {
        requireActive();
        if (programs == null) programs = new ItemProgramInvocations(content, main, this::requireThread);
        programs.bind(host);
    }

    /** World's damage path for bleeds and launch for combos; null when World goes away, which ends both. */
    void bindWorldEffects(com.apeyron.theatron.api.world.WorldEntityEffectsContract world, com.apeyron.theatron.api.MainThread main) {
        if (closed) return;
        requireThread();
        bleeds.bind(world, main);
        combos.bind(world, main);
    }

    /** World's impact for explosive projectiles; null when World goes away, which removes every one in flight. */
    void bindWorldExplosions(WorldExplosionContract world, com.apeyron.theatron.api.MainThread main) {
        if (closed) return;
        requireThread();
        explosives.bind(world, main);
        if (world == null) impacts.clear();
    }

    int activeExplosives() { return explosives.activeCount(); }

    /** World's module-only bedrock break; null when World goes away, which ends every dig. */
    void bindBedrockBreaks(com.apeyron.theatron.api.world.WorldBedrockBreakContract world, com.apeyron.theatron.api.MainThread main) {
        if (closed) return;
        requireThread();
        bedrock.bind(world, main);
    }

    /** Regions' reads for a bedrock tool's allowed regions; null leaves such a tool breaking nothing. */
    void bindRegions(com.apeyron.theatron.api.region.RegionReadContract regions) {
        if (closed) return;
        requireThread();
        bedrock.bindRegions(regions);
    }

    @Override public EffectOperation<com.apeyron.theatron.api.content.ItemComboContract.Counted> combo(
        com.apeyron.theatron.api.content.ItemComboContract.Request request) {
        requireActive();
        var result = combos.combo(Objects.requireNonNull(request, "request"));
        return new EffectOperation<>(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(result));
    }

    @Override public EffectOperation<com.apeyron.theatron.api.content.ItemBleedContract.Bled> bleed(
        com.apeyron.theatron.api.content.ItemBleedContract.Request request) {
        requireActive();
        var result = bleeds.start(Objects.requireNonNull(request, "request"));
        return new EffectOperation<>(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(result));
    }

    /** Keyed on the admitted source like charges: its stack must still sit in the slot it was observed in. */
    @Override public EffectOperation<com.apeyron.theatron.api.content.ItemThrustContract.Charged> charge(
        com.apeyron.theatron.api.content.ItemThrustContract.Charge request) {
        requireActive(); Objects.requireNonNull(request, "request");
        var result = thrusts.start(request, admission.heldSlot(request.playerId(), request.item(), request.sourceId()));
        return new EffectOperation<>(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(result));
    }

    @Override public EffectOperation<com.apeyron.theatron.api.content.ItemThrustContract.Released> release(
        com.apeyron.theatron.api.content.ItemThrustContract.Release request) {
        requireActive(); Objects.requireNonNull(request, "request");
        var result = thrusts.release(request, admission.heldSlot(request.playerId(), request.item(), request.sourceId()));
        return new EffectOperation<>(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(result));
    }

    void bindThrustFeedback(com.apeyron.theatron.api.MainThread main) {
        if (cooldownFeedback != null) cooldownFeedback.close();
        cooldownFeedback = new ItemCooldownFeedback(Bukkit::getPlayer, () -> {
            var rows = new java.util.ArrayList<>(admission.cooldownSnapshot());
            rows.addAll(namedCooldowns.cooldownSnapshot());
            return rows;
        });
        thrusts.feedback(new ItemThrustFeedback(main, tick, Bukkit::getPlayer, failure));
    }

    int activeThrusts() { return thrusts.activeCount(); }

    boolean diggingBedrock(UUID player) { return bedrock.digging(player); }

    /** Whether {@code frame} is an explosive impact's frame, inside which World's terrain job breaks blocks: a custom block's
     * blast policy decides such a break, never its break rules, since an explosion holds no tool. */
    boolean explosionTerrain(AbilityCausation frame) { return impacts.containsKey(frame); }

    @Override public boolean cooldownReady(ItemCooldownKey key) {
        return namedCooldowns.ready(key);
    }

    @Override public EffectOperation<ItemCooldownContract.Result> setCooldown(ItemCooldownContract.Request request) {
        var result = namedCooldowns.set(request);
        if (result == ItemCooldownContract.Result.APPLIED && cooldownFeedback != null) cooldownFeedback.refresh(request.key().playerId(), ItemCooldownFeedback.identity(request.key().item().key(), request.key().name()));
        return new EffectOperation<>(UUID.randomUUID(), java.util.concurrent.CompletableFuture.completedFuture(result));
    }

    @Override public EffectOperation<ItemInteractionContract.Result> submit(ItemInteractionContract.Request request) {
        requireActive();
        var result = admission.submit(Objects.requireNonNull(request, "request"));
        if (cooldownFeedback != null) cooldownFeedback.refresh(request.playerId(), ItemCooldownFeedback.identity(request.item().key(), request.bindingId()));
        return result;
    }

    @Override public EffectOperation<ItemChargeContract.Result> mutate(ItemChargeContract.Request request) {
        requireActive();
        return admission.mutateCharge(Objects.requireNonNull(request, "request"));
    }

    @Override public EffectOperation<com.apeyron.theatron.api.content.ItemExperienceContract.Bottled> bottle(
        com.apeyron.theatron.api.content.ItemExperienceContract.Request request) {
        requireActive();
        return admission.bottleExperience(Objects.requireNonNull(request, "request"));
    }

    @Override public Registration subscribe(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener) {
        requireActive(); Objects.requireNonNull(kind, "kind"); Objects.requireNonNull(item, "item");
        Objects.requireNonNull(listener, "listener");
        if (!ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS) throw new IllegalStateException("Item subscription budget exceeded");
        var subscription = new Subscription(kind, item, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onInteract(PlayerInteractEvent event) {
        if (closed || event.getHand() == null || event.useItemInHand() == Event.Result.DENY) return;
        Button button = event.getAction().isLeftClick() ? Button.LEFT
            : event.getAction().isRightClick() ? Button.RIGHT : null;
        if (button == null) return;
        var block = event.getClickedBlock();
        if (block != null && event.useInteractedBlock() == Event.Result.DENY) return;
        Target target = block == null ? new Air(location(event.getPlayer().getLocation()))
            : blockTarget(block);
        interact(event.getPlayer(), event.getItem(), event.getHand(), button, target);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onInteractEntity(PlayerInteractEntityEvent event) {
        // A furniture admission's protection query: nothing was clicked.
        if (closed || event instanceof com.apeyron.theatron.api.content.ContentInteractionPreflight) return;
        var target = event.getRightClicked();
        interact(event.getPlayer(), event.getPlayer().getInventory().getItem(event.getHand()), event.getHand(), Button.RIGHT,
            new Entity(target.getUniqueId(), location(target.getLocation()), target instanceof LivingEntity));
    }

    @EventHandler public void onQuit(PlayerQuitEvent event) {
        retirePlayer(event.getPlayer().getUniqueId());
        thrusts.retirePlayer(event.getPlayer().getUniqueId());
        bedrock.retirePlayer(event.getPlayer().getUniqueId());
        bleeds.retireAttacker(event.getPlayer().getUniqueId());
        bleeds.retireVictim(event.getPlayer().getUniqueId());
        combos.retireAttacker(event.getPlayer().getUniqueId());
        combos.retireTarget(event.getPlayer().getUniqueId());
        // Before Paper saves the player: an infinite grant must never reach the player file.
        if (!closed) equippedEffects.forget(event.getPlayer());
    }

    @EventHandler public void onWorldChange(org.bukkit.event.player.PlayerChangedWorldEvent event) {
        retirePlayer(event.getPlayer().getUniqueId());
        thrusts.retirePlayer(event.getPlayer().getUniqueId());
        bleeds.retireAttacker(event.getPlayer().getUniqueId());
        combos.retireAttacker(event.getPlayer().getUniqueId());
        combos.retireTarget(event.getPlayer().getUniqueId());
        bedrock.retirePlayer(event.getPlayer().getUniqueId());
        if (closed) return;
        // Grants are retired with the rest of the player's state, then acquired again from the
        // equipment that travelled with them.
        equippedEffects.retire(event.getPlayer());
        equippedEffects.sync(event.getPlayer());
    }

    /** Changing slot ends a charge and a bedrock dig and starts a combo again. A cancelled change moved nothing, so it ends nothing. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onHeldSlot(org.bukkit.event.player.PlayerItemHeldEvent event) {
        if (closed || event.isCancelled()) return;
        thrusts.retirePlayer(event.getPlayer().getUniqueId());
        bedrock.retirePlayer(event.getPlayer().getUniqueId());
        combos.reset(event.getPlayer().getUniqueId());
    }

    /**
     * Dropping an item ends a charge, as in the reference, whichever item it was. A Theatron stack is also
     * observed as DROP (ADR-0138): once per uncancelled event, after it went through, never cancelling it.
     */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDrop(org.bukkit.event.player.PlayerDropItemEvent event) {
        if (closed || event.isCancelled()) return;
        thrusts.retirePlayer(event.getPlayer().getUniqueId());
        observe(event, Kind.DROP, event.getPlayer(), event.getItemDrop().getItemStack(), Optional.empty(), Optional.empty(),
            location(event.getPlayer().getLocation()));
    }

    /** A player picking a Theatron stack up is observed as PICKUP (ADR-0138); a hopper or a mob is not a player. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPickup(org.bukkit.event.entity.EntityPickupItemEvent event) {
        if (closed || event.isCancelled() || !(event.getEntity() instanceof Player player)) return;
        observe(event, Kind.PICKUP, player, event.getItem().getItemStack(), Optional.empty(), Optional.empty(),
            location(player.getLocation()));
    }

    /** Swapping hands ends a charge and a bedrock dig and starts a combo again. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onSwapHands(org.bukkit.event.player.PlayerSwapHandItemsEvent event) {
        if (closed || event.isCancelled()) return;
        thrusts.retirePlayer(event.getPlayer().getUniqueId());
        bedrock.retirePlayer(event.getPlayer().getUniqueId());
        combos.reset(event.getPlayer().getUniqueId());
    }

    /**
     * A dig on any block ends the player's bedrock dig; a dig on an enabled block with an enabling tool starts
     * one. Observed only: the event, its instant-break flag and every block's hardness stay as they are.
     */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockDamage(org.bukkit.event.block.BlockDamageEvent event) {
        if (closed || event.isCancelled()) return;
        requireThread();
        bedrock.start(event.getPlayer(), event.getBlock());
    }

    /** Paper raises this when the client stops digging, including when it turns to another block. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onBlockDamageAbort(org.bukkit.event.block.BlockDamageAbortEvent event) {
        if (!closed) bedrock.retirePlayer(event.getPlayer().getUniqueId());
    }

    /** A bedrock dig's own break, after every listener: its chance drop follows the break's drops. Observed only. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBedrockBroken(BlockBreakEvent event) {
        if (!closed) bedrock.observeBreak(event);
    }

    /** Join and respawn recompute grants from current equipment; join also strips a grant a crash saved. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(org.bukkit.event.player.PlayerJoinEvent event) {
        if (closed) return;
        requireThread();
        equippedEffects.sync(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onRespawn(com.destroystokyo.paper.event.player.PlayerPostRespawnEvent event) {
        if (closed) return;
        requireThread();
        equippedEffects.sync(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPotionEffect(org.bukkit.event.entity.EntityPotionEffectEvent event) {
        if (closed) return;
        requireThread();
        equippedEffects.observe(event);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onHit(EntityDamageByEntityEvent event) {
        if (closed || event.isCancelled() || !(event.getEntity() instanceof LivingEntity victim)) return;
        double damage = event.getFinalDamage();
        if (!Double.isFinite(damage)) return;
        // Typed HIT reports the health this hit removes: overkill and a victim already dead deal nothing.
        double dealt = Math.min(damage, Math.max(0, victim.getHealth()));
        requireThread();
        // Raised inside an ability operation, the hit is generated: its frame travels with the HIT and the KILL.
        Optional<AbilityCausation> causation = AbilityCausation.current().filter(AbilityCausation::generated);
        ContentPlan plan = content.snapshot();
        // An explosive's impact deals World's damage as the player; the frame it carries names the projectile's Item.
        Attribution impact = causation.map(impacts::get)
            .filter(value -> value.playerId().equals(event.getDamager().getUniqueId())).orElse(null);
        Attribution attributed = impact != null ? impact
            : event.getDamager() instanceof Player player
            ? attribution(plan, player, player.getInventory().getItemInMainHand(), Optional.of(Slot.MAIN_HAND))
            : event.getDamager() instanceof Projectile projectile ? projectileSources.get(projectile) : null;
        if (!current(attributed, plan) || !acceptEvent(event)) return;
        Attribution source = attributed.causedBy(causation);
        var hitLocation = location(event.getEntity().getLocation());
        // A bleed tick is the bleed's damage, not the attacker's hit: Paper listeners, Flow's global payloads and
        // kill credit see every tick; Item observers see none, the first included.
        boolean bleedTick = bleeds.ticking(event.getDamager().getUniqueId(), victim.getUniqueId());
        Occurrence occurrence = dealt > 0 && !bleedTick ? physical(source, new Occurrence(Kind.HIT, source.playerId(), source.item(), source.slot(),
            Optional.empty(), Optional.of(new Entity(event.getEntity().getUniqueId(), hitLocation, true)), hitLocation,
            Optional.empty(), OptionalDouble.of(dealt), causation)) : null;
        if (damage > 0 && damageSources.size() < MAX_DAMAGE_SOURCES)
            damageSources.put(event, source);
        // Global melee includes zero damage; projectile victim observations remain owned by Flow, and so do an impact's.
        if (impact == null && event.getDamager() instanceof Player) forwardMelee(event, source, plan, damage);
        if (occurrence == null || closed || !current(source, plan)) return;
        deliver(source.generation(), source.owner(), occurrence);
    }

    private void forwardMelee(EntityDamageByEntityEvent event, Attribution source, ContentPlan plan, double damage) {
        try {
            Location targetLocation = event.getEntity().getLocation();
            var hit = physicalOccurrence("player.hit-entity", source.playerId(), targetLocation,
                Map.of("entityType", event.getEntityType().getKey().toString(), "amount", damage,
                    "weapon", source.item().item().key()));
            Player victim = event.getEntity() instanceof Player player ? player : null;
            PlayerState victimOwner = victim == null ? null : playerState(victim);
            var damaged = victim == null ? null : physicalOccurrence("player.damaged", victim.getUniqueId(), targetLocation,
                Map.of("attacker", "minecraft:player", "amount", damage,
                    "cause", event.getCause().name().toLowerCase(java.util.Locale.ROOT)));
            // Capture both payloads and victim lifetime before even the Item interaction callback.
            var attacker = (Player) event.getDamager();
            // Only the player's own swing is a left click: a hit an ability generated (a bleed tick, a cone, a
            // thrust, an explosion) names its generators, and its player never clicked.
            if (AbilityCausation.current().filter(frame -> !frame.generators().isEmpty()).isEmpty())
                interact(attacker, attacker.getInventory().getItemInMainHand(), EquipmentSlot.HAND, Button.LEFT,
                    new Entity(event.getEntity().getUniqueId(), location(targetLocation), true));
            forward(hit, () -> current(source, plan));
            if (damaged != null) forward(damaged, () -> current(source, plan) && victimOwner != null
                && players.get(victim.getUniqueId()) == victimOwner && !retiringPlayers.contains(victim.getUniqueId())
                && victim.isOnline() && !victim.isDead());
        } catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot stop typed Item observers. */ }
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDeath(EntityDeathEvent event) {
        // Paper's death event is cancellable: a prevented death is no kill, whatever the damage predicted.
        if (closed || event.isCancelled()) return;
        requireThread();
        Attribution source = damageSources.remove(event.getEntity().getLastDamageCause());
        var deathLocation = location(event.getEntity().getLocation());
        bleeds.retireVictim(event.getEntity().getUniqueId());
        combos.retireTarget(event.getEntity().getUniqueId());
        if (event.getEntity() instanceof Player dead) {
            retirePlayer(dead.getUniqueId());
            thrusts.retirePlayer(dead.getUniqueId());
            bedrock.retirePlayer(dead.getUniqueId());
            equippedEffects.retire(dead);
            bleeds.retireAttacker(dead.getUniqueId());
            combos.retireAttacker(dead.getUniqueId());
        }
        ContentPlan plan = content.snapshot();
        if (!current(source, plan) || !acceptEvent(event)) return;
        deliver(source.generation(), source.owner(), physical(source,
            new Occurrence(Kind.KILL, source.playerId(), source.item(), source.slot(), Optional.empty(),
                Optional.of(new Entity(event.getEntity().getUniqueId(), deathLocation, true)), deathLocation,
                Optional.empty(), OptionalDouble.empty(), source.causation())));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onLaunch(PlayerLaunchProjectileEvent event) {
        if (closed || event.isCancelled()) return;
        captureProjectile(event.getPlayer(), event.getItemStack(), event.getProjectile(), Optional.empty());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onShoot(EntityShootBowEvent event) {
        if (closed || event.isCancelled()) return;
        if (event.getEntity() instanceof Player player && event.getProjectile() instanceof Projectile projectile)
            captureProjectile(player, event.getBow(), projectile,
                Optional.of(event.getHand() == EquipmentSlot.HAND ? Slot.MAIN_HAND : Slot.OFF_HAND));
    }

    private void captureProjectile(Player player, ItemStack item, Projectile projectile, Optional<Slot> slot) {
        requireThread();
        ContentPlan plan = content.snapshot();
        try {
            String key = content.itemKey(item);
            if (key == null || !plan.items().containsKey(key)) return;
            var data = projectile.getPersistentDataContainer();
            // Ownership survives attribution retirement, saturation and repeated launch adapters.
            if (data.has(PROJECTILE_OBSERVATION_OWNER)) return;
            data.set(PROJECTILE_OBSERVATION_OWNER, PersistentDataType.STRING, observationEpoch);
            resetTick();
            Attribution source = attribution(plan, player, item, slot);
            if (source != null && projectileSources.size() < MAX_DAMAGE_SOURCES)
                projectileSources.putIfAbsent(projectile, source);
        } catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot affect native launch. */ }
        }
    }

    @Override
    public EffectOperation<com.apeyron.theatron.api.content.ItemContainerContract.Result> move(
        com.apeyron.theatron.api.content.ItemContainerContract.Request request
    ) {
        requireActive(); Objects.requireNonNull(request, "request");
        var id = UUID.randomUUID();
        try {
            // The session owner decides and applies the move against the same session, refusal rule
            // and revision that native gestures answer to.
            var result = containers.move(request);
            return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(result));
        } catch (RuntimeException failure) {
            return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.failedFuture(failure));
        }
    }

    @Override public java.util.OptionalLong containerRevision(UUID playerId) {
        requireActive(); Objects.requireNonNull(playerId, "playerId");
        return containers.revision(playerId);
    }

    @Override public EffectOperation<ItemInventoryContract.Result> inventory(ItemInventoryContract.Request request) {
        requireActive(); Objects.requireNonNull(request, "request");
        var id = UUID.randomUUID();
        try {
            var generation = content.generation();
            Player player = Bukkit.getPlayer(request.playerId());
            if (player == null || !player.isOnline() || player.isDead())
                return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(ItemInventoryContract.Result.PLAYER_UNAVAILABLE));
            PlayerState owner = playerState(player);
            if (owner == null)
                return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(ItemInventoryContract.Result.LIMIT));
            Runnable guard = () -> {
                requireActive();
                if (content.generation() != generation || players.get(request.playerId()) != owner
                    || retiringAll || pendingRetirement != null || retiringPlayers.contains(request.playerId())
                    || !player.isOnline() || player.isDead())
                    throw new IllegalStateException("Item inventory source retired during effect");
                com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.requireActive();
            };
            return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(
                ContentInventoryEffects.apply(content, player, request, guard)));
        } catch (RuntimeException error) {
            return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.failedFuture(error));
        }
    }

    @Override public EffectOperation<ItemProjectileContract.Result> launch(ItemProjectileContract.Request request) {
        requireActive(); Objects.requireNonNull(request, "request");
        var id = UUID.randomUUID();
        try { return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(launchItemProjectile(request))); }
        catch (RuntimeException error) { return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.failedFuture(error)); }
    }

    private ItemProjectileContract.Result launchItemProjectile(ItemProjectileContract.Request request) {
        var type = ContentProjectileTypes.require(request.projectile());
        var generation = content.generation();
        ContentPlan plan = generation.plan();
        var definition = plan.items().get(request.item().key());
        if (definition == null) return ItemProjectileContract.Result.ITEM_UNAVAILABLE;
        Player player = Bukkit.getPlayer(request.playerId());
        if (player == null || !player.isOnline() || player.isDead()) return ItemProjectileContract.Result.PLAYER_UNAVAILABLE;
        PlayerState owner = playerState(player);
        if (owner == null || projectileSources.size() >= MAX_DAMAGE_SOURCES) return ItemProjectileContract.Result.LIMIT;
        var source = new Attribution(request.playerId(), new Snapshot(request.item(), definition.carrierMaterial(), 1,
            plan.acquiredDeploymentId()), Optional.empty(), generation, owner);
        var launched = launchAttributed(player, type, source, plan, projectile -> {},
            () -> player.getEyeLocation().getDirection().normalize().multiply(request.velocity()));
        return launched == null ? ItemProjectileContract.Result.LAUNCH_REJECTED : ItemProjectileContract.Result.DISPATCHED;
    }

    @Override public EffectOperation<ItemExplosiveContract.Launched> launch(ItemExplosiveContract.Launch request) {
        requireActive(); Objects.requireNonNull(request, "request");
        var id = UUID.randomUUID();
        try { return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.completedFuture(launchExplosive(request))); }
        catch (RuntimeException error) { return new EffectOperation<>(id, java.util.concurrent.CompletableFuture.failedFuture(error)); }
    }

    /**
     * The same attributed launch as an Item projectile, from the admitted stack, which must still be held
     * with the charges it needs. The launch pays for itself: checked before, spent after through the one
     * charge path, in this one server-thread call. A refused launch costs nothing; an applied one has paid
     * exactly once; a projectile that cannot be paid for is removed, so nothing launched flies unpaid.
     */
    private ItemExplosiveContract.Launched launchExplosive(ItemExplosiveContract.Launch request) {
        if (!explosives.available()) return launched(AbilityOutcome.FAILED, "No explosion provider is available");
        // The impact is generated one level below the work that launches it; beyond the cap nothing launches.
        var launchFrame = AbilityCausation.current().orElseGet(() -> AbilityCausation.root(request.item(), Optional.empty()));
        var impactFrame = launchFrame.generate(request.ability()).orElse(null);
        if (impactFrame == null)
            return launched(AbilityOutcome.DENIED, "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was launched");
        switch (admission.chargesAvailable(request.playerId(), request.item(), request.sourceId(), request.charges())) {
            case STALE: return launched(AbilityOutcome.STALE, "The observed stack is no longer held");
            case DENIED: return launched(AbilityOutcome.DENIED, "The observed source's owner lapsed");
            case INCOMPATIBLE: return launched(AbilityOutcome.FAILED, "The observed Item holds no charges");
            case INSUFFICIENT: return launched(AbilityOutcome.INSUFFICIENT_RESOURCE, "Fewer than " + request.charges() + " charges remain");
            default: break;
        }
        var generation = content.generation();
        ContentPlan plan = generation.plan();
        var definition = plan.items().get(request.item().key());
        Player player = Bukkit.getPlayer(request.playerId());
        PlayerState owner = player == null ? null : playerState(player);
        if (definition == null || owner == null) return launched(AbilityOutcome.STALE, "The player or the Item is unavailable");
        if (projectileSources.size() >= MAX_DAMAGE_SOURCES)
            return launched(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's Item projectile budget is full");
        var source = new Attribution(request.playerId(), new Snapshot(request.item(), definition.carrierMaterial(), 1,
            plan.acquiredDeploymentId()), Optional.empty(), generation, owner, Optional.of(impactFrame));
        var kind = request.kind();
        var projectile = launchAttributed(player, kind == ExplosiveProjectile.FIREBALL ? Fireball.class : WitherSkull.class, source, plan,
            launching -> {
                // Marked before Paper's callbacks run, and for good: wherever it lands, its own hit and explosion are cancelled.
                launching.getPersistentDataContainer().set(EXPLOSIVE, PersistentDataType.STRING, observationEpoch);
                launching.setShooter(player);
                // Harmless even where nothing cancels it any more: no blast, no fire.
                if (launching instanceof Fireball fireball) { fireball.setYield(0); fireball.setIsIncendiary(false); }
                if (launching instanceof WitherSkull skull) skull.setCharged(kind.charged());
            }, () -> player.getEyeLocation().getDirection().normalize().multiply(request.speed()));
        if (projectile == null) return launched(AbilityOutcome.CANCELLED, "The server refused the launch");
        // Paper's launch callbacks ran since the check. If one changed the stack so it can no longer pay, the
        // debit is refused like any spend, the projectile goes before it is tracked, and nothing was spent.
        ItemChargeContract.Result paid;
        try {
            paid = request.charges() == 0 ? ItemChargeContract.Result.APPLIED : admission.applyCharge(new ItemChargeContract.Request(
                request.playerId(), request.item(), request.sourceId(), -request.charges()));
        } catch (RuntimeException error) { unlaunch(projectile); throw error; }
        if (paid != ItemChargeContract.Result.APPLIED) {
            unlaunch(projectile);
            return launched(switch (paid) {
                case STALE -> AbilityOutcome.STALE;
                case DENIED -> AbilityOutcome.DENIED;
                case INSUFFICIENT -> AbilityOutcome.INSUFFICIENT_RESOURCE;
                default -> AbilityOutcome.FAILED;
            }, "The launch could not be paid (" + paid.name().toLowerCase(java.util.Locale.ROOT) + "); the projectile was removed");
        }
        explosives.track(projectile, new ItemExplosives.Flight(request.playerId(), kind, request.speed(), request.power(),
            request.terrain(), request.ability(), launchFrame, impactFrame, () -> current(source, plan), projectile.getVelocity()));
        return launched(AbilityOutcome.APPLIED, request.charges() == 0 ? "Launched" : "Launched for " + request.charges() + " charges");
    }

    /** A launched projectile that cannot stay: no attribution, never tracked, removed unexploded. */
    private void unlaunch(Projectile projectile) {
        projectileSources.remove(projectile);
        explosives.forget(projectile);
        projectile.remove();
    }

    private static ItemExplosiveContract.Launched launched(AbilityOutcome outcome, String detail) {
        return new ItemExplosiveContract.Launched(outcome, detail);
    }

    /**
     * The one Item launch path. Content ownership and attribution are in place before Paper's launch
     * callbacks run; the velocity follows the current facing once the launch returns, as the legacy
     * action did. A launch the server refused returns null; a retired invocation, generation or player
     * fails and removes the projectile it created.
     */
    private Projectile launchAttributed(Player player, Class<? extends Projectile> type, Attribution source, ContentPlan plan,
                                        Consumer<Projectile> configure, Supplier<org.bukkit.util.Vector> velocity) {
        requireProjectileSource(source, plan);
        Projectile[] created = new Projectile[1];
        try {
            Projectile launched = player.launchProjectile(type, null, projectile -> {
                created[0] = projectile;
                requireProjectileSource(source, plan);
                projectile.getPersistentDataContainer().set(PROJECTILE_OBSERVATION_OWNER, PersistentDataType.STRING, observationEpoch);
                configure.accept(projectile);
                projectileSources.put(projectile, source);
            });
            requireProjectileSource(source, plan);
            if (!launched.isValid() || launched.isDead()) {
                projectileSources.remove(launched);
                return null;
            }
            var direction = velocity.get();
            requireProjectileSource(source, plan);
            launched.setVelocity(direction);
            return launched;
        } catch (RuntimeException error) {
            if (created[0] != null) {
                projectileSources.remove(created[0]);
                created[0].remove();
            }
            throw error;
        }
    }

    private void requireProjectileSource(Attribution source, ContentPlan plan) {
        requireActive();
        if (!current(source, plan)) throw new IllegalStateException("Item projectile source retired during launch");
        com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.requireActive();
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onProjectileHit(ProjectileHitEvent event) {
        if (closed || event.isCancelled()) return;
        requireThread();
        ContentPlan plan = content.snapshot();
        Attribution source = projectileSources.get(event.getEntity());
        // An explosive lands once, whatever the observation budget: its vanilla hit and explosion are
        // cancelled, so World's impact is the only effect it has.
        var flight = explosives.land(event.getEntity());
        if (!current(source, plan)) return;
        if (acceptEvent(event)) observeProjectileHit(event, source, plan);
        if (flight != null && !closed && current(source, plan)) impact(event, flight, source);
    }

    private void observeProjectileHit(ProjectileHitEvent event, Attribution source, ContentPlan plan) {
        Target target = event.getHitEntity() != null
            ? new Entity(event.getHitEntity().getUniqueId(), location(event.getHitEntity().getLocation()), event.getHitEntity() instanceof LivingEntity)
            : event.getHitBlock() != null ? blockTarget(event.getHitBlock())
            : null;
        var actionLocation = target == null ? location(event.getEntity().getLocation()) : actionLocation(target);
        // An explosive's hit is generated by the ability that launched it, like everything its impact does.
        var occurrence = physical(source, new Occurrence(Kind.PROJECTILE_HIT, source.playerId(), source.item(), source.slot(),
            Optional.empty(), Optional.ofNullable(target), actionLocation, Optional.empty(), OptionalDouble.empty(), source.causation()));
        forwardProjectile(event, source, plan);
        if (closed || !current(source, plan)) return;
        deliver(source.generation(), source.owner(), occurrence);
    }

    /**
     * World resolves the landing where it happened. Its hits, kills and broken blocks carry the impact's
     * frame, which names this projectile's attribution until its terrain job ends.
     */
    private void impact(ProjectileHitEvent event, ItemExplosives.Flight flight, Attribution source) {
        var frame = flight.impactFrame;
        if (impacts.size() >= MAX_IMPACTS) { var oldest = impacts.keySet().iterator(); oldest.next(); oldest.remove(); }
        impacts.put(frame, source);
        try {
            Optional<UUID> struck = Optional.ofNullable(event.getHitEntity()).map(org.bukkit.entity.Entity::getUniqueId);
            var exploded = explosives.detonate(flight, location(event.getEntity().getLocation()), struck);
            exploded.terrain().whenComplete((ignored, error) -> impacts.remove(frame, source));
        } catch (RuntimeException error) {
            impacts.remove(frame, source);
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot affect the landing. */ }
        }
    }

    /** An explosive's own vanilla hit never lands: World's impact replaces it, and a retired or reloaded one does nothing. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void onExplosiveHurt(EntityDamageByEntityEvent event) {
        if (explosive(event.getDamager())) event.setCancelled(true);
    }

    /** Again after every plugin that may act on the hit, so none can land the vanilla hit beside World's impact. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onExplosiveHurtReasserted(EntityDamageByEntityEvent event) {
        if (explosive(event.getDamager())) event.setCancelled(true);
    }

    /**
     * Nor does its vanilla explosion (a wither skull's has a fixed power of 1): cancelled first, and again
     * after every other plugin but monitors, so un-cancelling it at NORMAL or HIGH changes nothing.
     */
    @EventHandler(priority = EventPriority.LOWEST)
    public void onExplosivePrime(ExplosionPrimeEvent event) {
        if (explosive(event.getEntity())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onExplosivePrimeReasserted(ExplosionPrimeEvent event) { onExplosivePrime(event); }

    /**
     * Should a monitor un-cancel the prime anyway, the blast still breaks nothing: its explode event is
     * cancelled with no blocks, first and again last. Nothing here changes an event at MONITOR.
     */
    @EventHandler(priority = EventPriority.LOWEST)
    public void onExplosiveBlast(EntityExplodeEvent event) {
        if (!explosive(event.getEntity())) return;
        event.setCancelled(true);
        event.blockList().clear();
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onExplosiveBlastReasserted(EntityExplodeEvent event) { onExplosiveBlast(event); }

    private static boolean explosive(org.bukkit.entity.Entity entity) {
        return entity instanceof Projectile && entity.getPersistentDataContainer().has(EXPLOSIVE);
    }

    private void forwardProjectile(ProjectileHitEvent event, Attribution source, ContentPlan plan) {
        try {
            String projectile = event.getEntity().getType().getKey().toString();
            var block = event.getHitBlock();
            var entity = event.getHitEntity();
            var blockHit = block == null ? null : physicalOccurrence("projectile.hit-block", source.playerId(),
                block.getLocation(), Map.of("projectile", projectile, "blockKey", block.getType().getKey().toString()));
            var entityHit = entity == null ? null : physicalOccurrence("projectile.hit-entity", source.playerId(),
                entity.getLocation(), Map.of("projectile", projectile, "entityType", entity.getType().getKey().toString()));
            // Both native payloads are detached before either sink callback can change the world.
            if (blockHit != null) forward(blockHit, () -> current(source, plan));
            if (entityHit != null) forward(entityHit, () -> current(source, plan));
        } catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot stop typed Item observers. */ }
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent event) {
        // A furniture removal's protection query is not a break the held Item made.
        if (event.isCancelled() || BukkitContentPlacementEvents.isRemovalPreflight(event)) return;
        var target = blockTarget(event.getBlock());
        // A break a block operation performed is generated: its frame travels with the BREAK.
        var causation = AbilityCausation.current().filter(AbilityCausation::generated);
        // An explosive's terrain breaks as the player, but the block is the projectile's Item's, not the hand's.
        var impact = causation.map(impacts::get).filter(source -> source.playerId().equals(event.getPlayer().getUniqueId()));
        if (impact.isPresent()) observe(event, Kind.BREAK, impact.get(), Optional.of(target), actionLocation(target), causation);
        else observe(event, Kind.BREAK, event.getPlayer(), event.getPlayer().getInventory().getItemInMainHand(),
            Optional.of(Slot.MAIN_HAND), Optional.of(target), actionLocation(target), causation);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent event) {
        if (event.isCancelled() || !event.canBuild() || BukkitContentPlacementEvents.isPreflight(event)) return;
        var target = blockTarget(event.getBlockPlaced());
        observe(event, Kind.PLACE, event.getPlayer(), event.getItemInHand(), equipmentSlot(event.getHand()),
            Optional.of(target), actionLocation(target));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onContentPlace(BukkitContentPlacementEvents.Placed event) {
        observe(event, Kind.PLACE, event.player(), event.item(), Optional.empty(),
            Optional.of(blockTarget(event.location().getBlock())), location(event.location()));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onConsume(PlayerItemConsumeEvent event) {
        if (event.isCancelled()) return;
        observe(event, Kind.CONSUME, event.getPlayer(), event.getItem(), equipmentSlot(event.getHand()), Optional.empty(),
            location(event.getPlayer().getLocation()));
    }

    private void observe(Event event, Kind kind, Player player, ItemStack stack,
                         Optional<Slot> slot, Optional<Target> target, WorldLocation actionLocation) {
        observe(event, kind, player, stack, slot, target, actionLocation, Optional.empty());
    }

    private void observe(Event event, Kind kind, Player player, ItemStack stack, Optional<Slot> slot,
                         Optional<Target> target, WorldLocation actionLocation, Optional<AbilityCausation> causation) {
        if (closed) return;
        requireThread();
        ContentPlan plan = content.snapshot();
        observe(event, kind, attribution(plan, player, stack, slot), target, actionLocation, causation);
    }

    private void observe(Event event, Kind kind, Attribution source, Optional<Target> target, WorldLocation actionLocation,
                         Optional<AbilityCausation> causation) {
        if (closed) return;
        requireThread();
        ContentPlan plan = content.snapshot();
        if (!current(source, plan) || !acceptEvent(event)) return;
        var occurrence = new Occurrence(kind, source.playerId(), source.item(), source.slot(), Optional.empty(), target, actionLocation,
            Optional.empty(), OptionalDouble.empty(), causation);
        // Successful Content placement is physical gameplay, unlike its protection-only preflight.
        occurrence = physical(source, occurrence);
        forwardNativeObservation(event, source, plan);
        if (closed || !current(source, plan)) return;
        deliver(source.generation(), source.owner(), occurrence);
    }

    private Occurrence physical(Attribution source, Occurrence occurrence) {
        return admission.capture(occurrence, () -> current(source, source.generation().plan()));
    }

    private void forwardNativeObservation(Event event, Attribution source, ContentPlan plan) {
        try {
            // Detach before either Flow or typed Item callbacks can mutate the player or event.
            Location location;
            String type;
            Map<String, Object> values = new HashMap<>();
            if (event instanceof PlayerItemConsumeEvent consume) {
                type = "item.consume";
                location = consume.getPlayer().getLocation();
                values.put("itemKey", source.item().item().key());
                values.put("amount", 1);
                if (consume.getHand() != null)
                    values.put("hand", consume.getHand().name().toLowerCase(java.util.Locale.ROOT));
            } else if (event instanceof BlockBreakEvent broken) {
                type = "block.break";
                location = broken.getBlock().getLocation();
                values.put("blockKey", broken.getBlock().getType().getKey().toString());
            } else if (event instanceof BlockPlaceEvent placed) {
                type = "block.place";
                location = placed.getBlockPlaced().getLocation();
                values.put("blockKey", placed.getBlockPlaced().getType().getKey().toString());
            } else return;
            forward(physicalOccurrence(type, source.playerId(), location, values),
                () -> current(source, plan));
        } catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot stop typed Item observers. */ }
        }
    }

    private GameplayEventSink.Occurrence physicalOccurrence(String type, UUID playerId, Location location,
                                                            Map<String, ?> values) {
        return new GameplayEventSink.Occurrence(
            "content:" + type + ":" + observationEpoch + ":" + (++observationSequence), type, playerId,
            new GameplayEventSink.Position(location.getWorld().getName(), location.getX(), location.getY(),
                location.getZ(), location.getYaw(), location.getPitch()),
            values, "content:items", "content:" + observationEpoch);
    }

    private void forward(GameplayEventSink.Occurrence occurrence, BooleanSupplier currentObservation) {
        try {
            if (closed || !currentObservation.getAsBoolean()) return;
            GameplayEventSink sink = eventSink.get();
            if (sink != null && !closed && currentObservation.getAsBoolean()) sink.emit(occurrence);
        } catch (RuntimeException error) {
            try { failure.accept(error); }
            catch (RuntimeException ignored) { /* Diagnostics cannot stop typed Item observers. */ }
        }
    }

    private static Optional<Slot> equipmentSlot(EquipmentSlot slot) {
        return switch (slot) {
            case HAND -> Optional.of(Slot.MAIN_HAND);
            case OFF_HAND -> Optional.of(Slot.OFF_HAND);
            case HEAD -> Optional.of(Slot.HEAD);
            case CHEST -> Optional.of(Slot.CHEST);
            case LEGS -> Optional.of(Slot.LEGS);
            case FEET -> Optional.of(Slot.FEET);
            default -> Optional.empty();
        };
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onEquipment(EntityEquipmentChangedEvent event) {
        if (closed || !(event.getEntity() instanceof Player player) || !player.isOnline() || player.isDead()) return;
        requireThread();
        // Grants read the equipment itself, ahead of the observation budget and replay guard below:
        // a skipped observation is a lost Item event, but a skipped grant change would outlive it.
        equippedEffects.sync(player);
        var generation = content.generation();
        ContentPlan plan = content.snapshot();
        // A hand that stops holding the charging Item ends the charge, and a main hand that stops holding the
        // comboing Item starts the count again, by any route (inventory, pickup, slot), ahead of the budget for
        // the same reason; a stack that only changed (durability, charges) is still the same Item.
        boolean mainHandChanged = heldItemChanged(plan, event, EquipmentSlot.HAND);
        if (thrusts.charging(player.getUniqueId()) && (mainHandChanged || heldItemChanged(plan, event, EquipmentSlot.OFF_HAND)))
            thrusts.retirePlayer(player.getUniqueId());
        if (mainHandChanged) combos.reset(player.getUniqueId());
        if (!acceptEvent(event)) return;
        PlayerState owner = playerState(player);
        if (owner == null) return;
        var slots = owner.equipment;
        Location location = player.getLocation();
        var actionLocation = location(location);
        var occurrences = new ArrayList<Occurrence>();
        for (var entry : event.getEquipmentChanges().entrySet()) {
            var slot = equipmentSlot(entry.getKey());
            if (slot.isEmpty()) continue;
            Snapshot previous = slots.getOrDefault(slot.get(), snapshot(plan, entry.getValue().oldItem())).orElse(null);
            Snapshot next = snapshot(plan, entry.getValue().newItem()).orElse(null);
            slots.put(slot.get(), Optional.ofNullable(next));
            if (Objects.equals(previous == null ? null : previous.item(), next == null ? null : next.item())) continue;
            if (previous != null) occurrences.add(new Occurrence(Kind.UNEQUIP, player.getUniqueId(), previous,
                slot, Optional.empty(), Optional.empty(), actionLocation));
            if (next != null) occurrences.add(new Occurrence(Kind.EQUIP, player.getUniqueId(), next,
                slot, Optional.empty(), Optional.empty(), actionLocation));
        }
        // Only physical changes reach global Flow. Lifecycle retire/reseed delivery stays typed-only.
        var forwarded = occurrences.stream().map(occurrence -> physicalOccurrence(
            occurrence.kind() == Kind.EQUIP ? "item.equip" : "item.unequip", occurrence.playerId(), location,
            Map.of("itemKey", occurrence.item().item().key(), "amount", 1,
                "equipmentSlot", occurrence.slot().orElseThrow().name().toLowerCase(java.util.Locale.ROOT))))
            .toList();
        BooleanSupplier currentObservation = () -> content.generation() == generation
            && players.get(player.getUniqueId()) == owner && !retiringAll
            && !retiringPlayers.contains(player.getUniqueId()) && player.isOnline() && !player.isDead();
        for (int index = 0; index < occurrences.size(); index++) {
            if (closed || !currentObservation.getAsBoolean()) return;
            var occurrence = admission.capture(occurrences.get(index), currentObservation);
            forward(forwarded.get(index), currentObservation);
            if (closed || !currentObservation.getAsBoolean()) return;
            deliver(generation, owner, occurrence);
        }
    }

    /** Whether {@code hand} now holds another Item, or none, than before; state changes of one stack are not. */
    private boolean heldItemChanged(ContentPlan plan, EntityEquipmentChangedEvent event, EquipmentSlot hand) {
        var change = event.getEquipmentChanges().get(hand);
        return change != null && !Objects.equals(snapshot(plan, change.oldItem()).map(Snapshot::item),
            snapshot(plan, change.newItem()).map(Snapshot::item));
    }

    private void retirePlayer(UUID playerId) {
        requireThread();
        if (closed) return;
        var generation = content.generation();
        resetTick();
        PlayerState owner = players.remove(playerId);
        if (owner != null) captureRetirementLocation(playerId, owner);
        if (programs != null) programs.retirePlayer(playerId);
        admission.retirePlayer(playerId);
        namedCooldowns.retirePlayer(playerId);
        if (cooldownFeedback != null) cooldownFeedback.hide(playerId);
        interactions.removeIf(value -> value.playerId().equals(playerId));
        damageSources.entrySet().removeIf(entry -> entry.getValue().playerId().equals(playerId)
            || entry.getKey().getEntity().getUniqueId().equals(playerId));
        projectileSources.values().removeIf(value -> value.playerId().equals(playerId));
        explosives.retirePlayer(playerId);
        impacts.values().removeIf(value -> value.playerId().equals(playerId));
        if (owner == null) return;
        retireCapturedEquipment(generation, playerId, owner);
    }

    private void retireCapturedEquipment(ActiveContentRuntime.Generation generation, UUID playerId, PlayerState owner) {
        retiringPlayers.add(playerId);
        try {
            var actionLocation = owner.location;
            owner.equipment.forEach((slot, item) -> item.ifPresent(value -> dispatch(generation,
                new Occurrence(Kind.UNEQUIP, playerId, value, Optional.of(slot), Optional.empty(), Optional.empty(), actionLocation),
                () -> retiringPlayers.contains(playerId))));
        } finally { retiringPlayers.remove(playerId); }
    }

    private static void captureRetirementLocation(UUID playerId, PlayerState owner) {
        Player player = Bukkit.getPlayer(playerId);
        if (player != null) owner.location = location(player.getLocation());
    }

    @EventHandler public void onEntityRemoved(EntityRemoveFromWorldEvent event) {
        requireThread();
        if (event.getEntity() instanceof Projectile projectile) { projectileSources.remove(projectile); explosives.forget(projectile); }
    }

    private Attribution attribution(ContentPlan plan, Player player, ItemStack stack, Optional<Slot> slot) {
        PlayerState owner = playerState(player);
        if (owner == null) return null;
        return snapshot(plan, stack).map(item -> new Attribution(player.getUniqueId(), item, slot, content.generation(), owner)).orElse(null);
    }

    private PlayerState playerState(Player player) {
        if (closed || retiringAll || pendingRetirement != null || retiringPlayers.contains(player.getUniqueId())
            || !player.isOnline() || player.isDead()) return null;
        resetTick();
        PlayerState owner = players.get(player.getUniqueId());
        if (owner == null && players.size() < MAX_PLAYERS) {
            owner = new PlayerState(location(player.getLocation()));
            players.put(player.getUniqueId(), owner);
        }
        if (owner != null) owner.location = location(player.getLocation());
        return owner;
    }

    private boolean current(Attribution source, ContentPlan plan) {
        if (retiringAll || source == null || source.generation() != content.generation() || source.generation().plan() != plan) return false;
        Player player = Bukkit.getPlayer(source.playerId());
        return player != null && player.isOnline() && !player.isDead()
            && players.get(source.playerId()) == source.owner() && !retiringPlayers.contains(source.playerId());
    }

    private static Block blockTarget(org.bukkit.block.Block block) {
        return new Block(new BlockPosition(block.getWorld().getUID(), block.getX(), block.getY(), block.getZ()),
            block.getType().getKey().toString());
    }

    private static WorldLocation actionLocation(Target target) {
        return switch (target) {
            case Air air -> air.origin();
            case Entity entity -> entity.location();
            case Block block -> new WorldLocation(block.position().worldId(),
                block.position().x() + .5, block.position().y() + .5, block.position().z() + .5, 0, 0);
        };
    }

    private void interact(Player player, ItemStack stack, EquipmentSlot hand, Button button, Target target) {
        requireThread();
        if (!player.isOnline()) return;
        ContentPlan plan = content.snapshot();
        Optional<Snapshot> observed = snapshot(plan, stack);
        if (observed.isEmpty()) return;
        resetTick();
        PlayerState owner = playerState(player);
        if (owner == null) return;
        var interaction = new Interaction(player.getUniqueId(), hand, button, observed.get().item(), target);
        if (interactions.size() >= MAX_INTERACTIONS_PER_TICK || !interactions.add(interaction)) return;
        var source = admission.capture(player, observed.get().item(), stack, hand, target instanceof Block,
            () -> players.get(player.getUniqueId()) == owner && !retiringAll && !retiringPlayers.contains(player.getUniqueId()));
        deliver(content.generation(), owner, new Occurrence(Kind.INTERACT, player.getUniqueId(), observed.get(),
            Optional.of(hand == EquipmentSlot.OFF_HAND ? Slot.OFF_HAND : Slot.MAIN_HAND),
            Optional.of(button), Optional.of(target), actionLocation(target), source));
    }

    private boolean acceptEvent(Event event) {
        resetTick();
        return gameplayEvents.size() < MAX_INTERACTIONS_PER_TICK && gameplayEvents.add(event);
    }

    private void resetTick() {
        int now = tick.getAsInt();
        var generation = content.generation();
        if (interactionGeneration != generation) {
            damageSources.clear(); projectileSources.clear(); players.clear(); generated.clear(); admission.reset();
            if (cooldownFeedback != null) cooldownFeedback.close();
            explosives.retireAll(); impacts.clear();
        }
        if (interactionGeneration != generation || interactionTick != now) {
            interactionGeneration = generation; interactionTick = now; interactions.clear(); gameplayEvents.clear();
        }
    }

    private void deliver(ActiveContentRuntime.Generation generation, PlayerState owner, Occurrence occurrence) {
        // Within one chain an identical generated observation reaches Item observers once. Paper
        // listeners and Flow's global payloads have already seen every event; nothing is cancelled.
        if (occurrence.causation().isPresent() && !firstInChain(occurrence)) return;
        // A native observation roots a new chain; a generated one continues its own.
        var origin = occurrence.causation().orElseGet(() -> AbilityCausation.root(occurrence.item().item(), Optional.empty()));
        if (programs != null && content.generation() == generation)
            programs.observe(occurrence, origin, () -> players.get(occurrence.playerId()) == owner
                && !retiringAll && !retiringPlayers.contains(occurrence.playerId()));
        dispatch(generation, occurrence, origin, () -> players.get(occurrence.playerId()) == owner
            && !retiringAll && !retiringPlayers.contains(occurrence.playerId()));
    }

    private boolean firstInChain(Occurrence occurrence) {
        Object target = occurrence.target().<Object>map(value -> switch (value) {
            case Entity entity -> entity.entityId();
            case Block block -> block.position();
            case Air ignored -> "air";
        }).orElse("none");
        if (!generated.add(new GeneratedKey(occurrence.kind(), occurrence.item().item(), target, occurrence.causation().orElseThrow())))
            return false;
        // Bounded: the oldest key goes first. A chain whose keys were evicted is still bounded by the depth cap.
        if (generated.size() > MAX_GENERATED) { var oldest = generated.iterator(); oldest.next(); oldest.remove(); }
        return true;
    }

    private void dispatch(ActiveContentRuntime.Generation generation, Occurrence occurrence, BooleanSupplier currentPlayer) {
        dispatch(generation, occurrence, AbilityCausation.root(occurrence.item().item(), Optional.empty()), currentPlayer);
    }

    private void dispatch(ActiveContentRuntime.Generation generation, Occurrence occurrence, AbilityCausation origin,
                          BooleanSupplier currentPlayer) {
        // Work a subscriber admits from this observation, on any later tick, stays inside its chain.
        var frame = origin.admitting(occurrence.item().item(), Optional.empty());
        // Snapshot delivery excludes newly registered callbacks; removal/replacement takes effect immediately.
        for (var subscription : List.copyOf(subscriptions)) {
            if (closed || content.generation() != generation || !currentPlayer.getAsBoolean()) return;
            if (!subscriptions.contains(subscription) || subscription.kind != occurrence.kind()
                || !subscription.item.equals(occurrence.item().item())) continue;
            try { AbilityCausation.within(frame, () -> { subscription.listener.accept(occurrence); return null; }); }
            catch (RuntimeException error) {
                try { failure.accept(error); }
                catch (RuntimeException ignored) { /* Diagnostics cannot stop unrelated subscribers. */ }
            }
        }
    }

    private Optional<Snapshot> snapshot(ContentPlan plan, ItemStack stack) {
        if (stack == null || stack.getType().isAir() || stack.getAmount() < 1 || stack.getAmount() > 99)
            return Optional.empty();
        String key = content.itemKey(stack);
        if (key == null || !plan.items().containsKey(key)) return Optional.empty();
        return Optional.of(new Snapshot(new RuntimeResourceReference(ITEM_KIND, key),
            stack.getType().getKey().toString(), stack.getAmount(), plan.acquiredDeploymentId()));
    }

    private static WorldLocation location(Location value) {
        return new WorldLocation(Objects.requireNonNull(value.getWorld()).getUID(),
            value.getX(), value.getY(), value.getZ(), value.getYaw(), value.getPitch());
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Item contracts require the server thread");
    }
    private void requireActive() { requireThread(); if (closed) throw new IllegalStateException("Item contracts are closed"); }
    @Override public void close() {
        requireThread();
        if (closed) return;
        if (programs != null) programs.close();
        finishPendingRetirement();
        retireAllPlayers();
        equippedEffects.close();
        bleeds.close();
        combos.close();
        thrusts.retireAll();
        explosives.close(); impacts.clear();
        bedrock.close();
        closed = true; subscriptions.clear(); interactions.clear(); gameplayEvents.clear();
        damageSources.clear(); projectileSources.clear(); players.clear(); generated.clear(); interactionGeneration = null;
        admission.reset();
        namedCooldowns.reset();
        if (cooldownFeedback != null) cooldownFeedback.close();
    }
    private record Attribution(UUID playerId, Snapshot item, Optional<Slot> slot,
                               ActiveContentRuntime.Generation generation, PlayerState owner, Optional<AbilityCausation> causation) {
        Attribution(UUID playerId, Snapshot item, Optional<Slot> slot, ActiveContentRuntime.Generation generation, PlayerState owner) {
            this(playerId, item, slot, generation, owner, Optional.empty());
        }
        Attribution causedBy(Optional<AbilityCausation> frame) {
            return frame.equals(causation) ? this : new Attribution(playerId, item, slot, generation, owner, frame);
        }
    }
    /** One generated observation: its kind, Item, target and complete causation, chain and depth included. */
    private record GeneratedKey(Kind kind, RuntimeResourceReference item, Object target, AbilityCausation causation) {}
    private static final class PlayerState {
        final EnumMap<Slot, Optional<Snapshot>> equipment = new EnumMap<>(Slot.class);
        WorldLocation location;
        PlayerState(WorldLocation location) { this.location = location; }
    }
    private record Interaction(UUID playerId, EquipmentSlot hand, Button button, RuntimeResourceReference item, Target target) {}
    private static final class Subscription {
        final Kind kind;
        final RuntimeResourceReference item;
        final Consumer<Occurrence> listener;
        Subscription(Kind kind, RuntimeResourceReference item, Consumer<Occurrence> listener) {
            this.kind = kind; this.item = item; this.listener = listener;
        }
    }
}
