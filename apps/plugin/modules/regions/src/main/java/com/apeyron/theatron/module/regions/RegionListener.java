package com.apeyron.theatron.module.regions;

import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityBreedEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerRespawnEvent;
import org.bukkit.event.world.WorldUnloadEvent;
import org.bukkit.event.inventory.InventoryOpenEvent;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;

import java.util.logging.Logger;

/**
 * The event-driven half of the region runtime — the modules that are enforced by CANCELLING a
 * thing rather than by ticking: the retained rule modules (keep-inventory,
 * item-use restrictions). WorldGuard exclusively owns standard PvP, spawning,
 * build and entry policy. Each handler asks {@link RegionRuntime} what the region
 * at the event's location says, and acts on it.
 *
 * <p>Everything here is already on the main thread — Bukkit dispatches events there — so no hop
 * is needed. Handlers ignore already-cancelled events and take the lowest-surprise action: a flag
 * that is {@code inherit}/absent changes nothing.
 */
public final class RegionListener implements Listener {

    private final RegionRuntime runtime;
    private final RegionAuthorization authorization;
    private final Logger logger;
    private final java.util.Map<String, Long> providerWarningTimes =
        new java.util.LinkedHashMap<>() {
            @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, Long> eldest) {
                return size() > 256;
            }
        };

    public RegionListener(RegionRuntime runtime) {
        this(runtime, (actor, action, target, scope) -> RegionAuthorization.Result.allow(
            RegionAuthorization.Reason.UNRESTRICTED, null), Logger.getLogger(RegionListener.class.getName()));
    }

    RegionListener(RegionRuntime runtime, RegionAuthorization authorization, Logger logger) {
        this.runtime = runtime;
        this.authorization = authorization;
        this.logger = logger;
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onInventoryOpen(InventoryOpenEvent event) {
        if (!(event.getPlayer() instanceof Player player)) return;
        if (!isContainerHolder(event.getInventory().getHolder())) return;
        org.bukkit.Location target = event.getInventory().getLocation();
        if (target != null && denied(player, RegionPolicy.StateRule.CHEST_ACCESS, target)) {
            event.setCancelled(true);
        }
    }

    static boolean isContainerHolder(org.bukkit.inventory.InventoryHolder holder) {
        return holder instanceof org.bukkit.block.Container
            || holder instanceof org.bukkit.block.DoubleChest
            || (holder instanceof org.bukkit.entity.Entity && !(holder instanceof Player));
    }

    /** Item restrictions also cover the block-place event path. */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent event) {
        if (placeDenied(event.getPlayer(), event.getBlock().getLocation())
            || runtime.itemUseDenied(event.getBlock().getLocation(), event.getItemInHand())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBreak(org.bukkit.event.block.BlockBreakEvent event) {
        if (breakDenied(event.getPlayer(), event.getBlock().getLocation())) event.setCancelled(true);
    }

    /**
     * Placements that raise no {@link BlockPlaceEvent} are governed as one: pouring a bucket places,
     * filling one breaks, and an item frame or painting is placed like a block (as WorldGuard's
     * `build` reads them). USE covers none of them: it is mechanism use only.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBucketEmpty(org.bukkit.event.player.PlayerBucketEmptyEvent event) {
        if (placeDenied(event.getPlayer(), event.getBlock().getLocation())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBucketFill(org.bukkit.event.player.PlayerBucketFillEvent event) {
        if (breakDenied(event.getPlayer(), event.getBlock().getLocation())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onHangingPlace(org.bukkit.event.hanging.HangingPlaceEvent event) {
        if (event.getPlayer() != null && placeDenied(event.getPlayer(), event.getEntity().getLocation())) {
            event.setCancelled(true);
        }
    }

    private boolean placeDenied(Player player, org.bukkit.Location at) {
        return denied(player, RegionPolicy.StateRule.BUILD, at)
            || denied(player, RegionPolicy.StateRule.BLOCK_PLACE, at);
    }

    private boolean breakDenied(Player player, org.bukkit.Location at) {
        return denied(player, RegionPolicy.StateRule.BUILD, at)
            || denied(player, RegionPolicy.StateRule.BLOCK_BREAK, at);
    }

    /** keep-inventory: a player who dies inside the region keeps their items and levels. */
    @EventHandler(priority = EventPriority.HIGH)
    public void onDeath(PlayerDeathEvent event) {
        if (runtime.hasModuleAt(event.getEntity().getLocation(), "keep-inventory")) {
            event.setKeepInventory(true);
            event.getDrops().clear();
            event.setKeepLevel(true);
            event.setDroppedExp(0);
        }
        runtime.clearMembership(event.getEntity(), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.DEATH);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBreed(EntityBreedEvent event) {
        if (
            runtime.animalBreedingDenied(event.getMother()) ||
            runtime.animalBreedingDenied(event.getFather())
        )
            event.setCancelled(true);
    }

    /**
     * `entry-requirement` — push back a player who may not be here.
     *
     * <p>On {@code PlayerMoveEvent}, and filtered to a BLOCK change before anything else is asked.
     * The event fires on every head turn — several times a tick per player — and running a region
     * scan on each would be exactly the per-tick cost ADR-0012 forbids. Turning your head inside a
     * region you are already in cannot change whether you are allowed in it.
     *
     * <p>Cancelling the move (rather than teleporting the player out) is the least surprising
     * enforcement: they walk into an invisible wall at the border, which is what every permission
     * plugin in the ecosystem does and what a player already understands.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onMove(org.bukkit.event.player.PlayerMoveEvent event) {
        var to = event.getTo();
        var from = event.getFrom();
        if (to.getBlockX() == from.getBlockX()
            && to.getBlockY() == from.getBlockY()
            && to.getBlockZ() == from.getBlockZ()) {
            return;
        }
        java.util.Set<String> before = java.util.Set.copyOf(runtime.containing(position(from)));
        java.util.Set<String> after = java.util.Set.copyOf(runtime.containing(position(to)));
        if (!after.equals(before)) {
            java.util.Set<String> entered = entered(before, after);
            java.util.Set<String> left = left(before, after);
            if (!entered.isEmpty()
                && denied(event.getPlayer(), RegionPolicy.StateRule.ENTRY, to, entered)) {
                event.setCancelled(true);
                return;
            }
            if (!left.isEmpty()
                && denied(event.getPlayer(), RegionPolicy.StateRule.EXIT, from, left)) {
                event.setCancelled(true);
                return;
            }
        }
        // Only somewhere they are NOT already standing can be refused: a player who is inside — put
        // there by a teleport, or by the region being drawn around them — must be able to walk out.
        if (runtime.entryDenialFor(event.getPlayer(), from) != null) return;

        String denial = runtime.entryDenialFor(event.getPlayer(), to);
        if (denial == null) return;
        event.setCancelled(true);
        // Action bar, not chat: a player walking along a border trips this many times a second, and
        // in chat that is a wall of text. The action bar overwrites itself.
        event.getPlayer().sendActionBar(net.kyori.adventure.text.Component.text(denial));
        return;
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onMovementObserved(org.bukkit.event.player.PlayerMoveEvent event) {
        var to = event.getTo();
        var from = event.getFrom();
        if (to == null || (to.getWorld().equals(from.getWorld())
            && to.getBlockX() == from.getBlockX() && to.getBlockY() == from.getBlockY()
            && to.getBlockZ() == from.getBlockZ())) return;
        runtime.updateMembership(event.getPlayer(), to);
    }

    @EventHandler public void onJoin(PlayerJoinEvent event) {
        runtime.updateMembership(event.getPlayer(), event.getPlayer().getLocation());
    }

    @EventHandler public void onRespawn(PlayerRespawnEvent event) {
        runtime.updateMembership(event.getPlayer(), event.getRespawnLocation());
    }

    @EventHandler public void onWorldChange(PlayerChangedWorldEvent event) {
        runtime.updateMembership(event.getPlayer(), event.getPlayer().getLocation());
    }

    @EventHandler public void onQuit(PlayerQuitEvent event) {
        runtime.clearMembership(event.getPlayer(), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.DISCONNECT);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) public void onWorldUnload(WorldUnloadEvent event) {
        runtime.clearMembershipInWorld(event.getWorld().getName());
    }

    /**
     * `item-use-restriction` — cancel the use of an item the region does not allow.
     *
     * <p>Both the interact and the place path: `PlayerInteractEvent` covers right-clicking with a
     * bow, a bucket, a pearl; placing a block is a separate event that does not go through it. A
     * restriction that stopped one and not the other would look arbitrary from inside the game.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onInteract(org.bukkit.event.player.PlayerInteractEvent event) {
        if (event.getAction() == org.bukkit.event.block.Action.PHYSICAL
            || (event.getClickedBlock() == null && event.getItem() == null)) return;
        org.bukkit.Location target = event.getClickedBlock() == null
            ? event.getPlayer().getLocation() : event.getClickedBlock().getLocation();
        java.util.List<RegionPolicy.StateRule> actions = interactionActions(
            event.getAction(),
            event.getClickedBlock() == null ? null : event.getClickedBlock().getType(),
            event.getPlayer().isSneaking() && event.getItem() != null);
        for (RegionPolicy.StateRule action : actions) {
            if (denied(event.getPlayer(), action, target)) {
                event.setCancelled(true);
                return;
            }
        }
        var item = event.getItem();
        if (item == null) return;
        if (runtime.itemUseDenied(event.getPlayer().getLocation(), item)) {
            event.setCancelled(true);
        }
    }

    /**
     * USE is mechanism use — doors, levers, buttons, anchors — as WorldGuard's `use` flag means it.
     * Right-clicking a plain block is how a block gets placed, and a player sneaking with an item
     * places against a mechanism instead of operating it; neither is USE, and BLOCK_PLACE already
     * governs both through {@link #onPlace}.
     */
    static java.util.List<RegionPolicy.StateRule> interactionActions(
        org.bukkit.event.block.Action interaction,
        org.bukkit.Material clickedBlock,
        boolean sneakingWithItem
    ) {
        if (interaction != org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK || clickedBlock == null
            || !clickedBlock.isInteractable() || sneakingWithItem) {
            return java.util.List.of();
        }
        return clickedBlock == org.bukkit.Material.RESPAWN_ANCHOR
            ? java.util.List.of(RegionPolicy.StateRule.USE, RegionPolicy.StateRule.RESPAWN_ANCHORS)
            : java.util.List.of(RegionPolicy.StateRule.USE);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onEntityInteract(org.bukkit.event.player.PlayerInteractEntityEvent event) {
        if (denied(event.getPlayer(), RegionPolicy.StateRule.INTERACT,
            event.getRightClicked().getLocation())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onDrop(org.bukkit.event.player.PlayerDropItemEvent event) {
        if (denied(event.getPlayer(), RegionPolicy.StateRule.ITEM_DROP,
            event.getItemDrop().getLocation())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onPickup(org.bukkit.event.entity.EntityPickupItemEvent event) {
        if (event.getEntity() instanceof Player player
            && denied(player, RegionPolicy.StateRule.ITEM_PICKUP, event.getItem().getLocation())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onBed(org.bukkit.event.player.PlayerBedEnterEvent event) {
        if (denied(event.getPlayer(), RegionPolicy.StateRule.SLEEP,
            event.getBed().getLocation())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onRide(org.bukkit.event.vehicle.VehicleEnterEvent event) {
        if (event.getEntered() instanceof Player player
            && denied(player, RegionPolicy.StateRule.RIDE, event.getVehicle().getLocation())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onMount(org.bukkit.event.entity.EntityMountEvent event) {
        if (event.getMount() instanceof org.bukkit.entity.Vehicle) return;
        if (event.getEntity() instanceof Player player
            && denied(player, RegionPolicy.StateRule.RIDE, event.getMount().getLocation())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onVehicleDestroy(org.bukkit.event.vehicle.VehicleDestroyEvent event) {
        Player player = actor(event.getAttacker());
        if (player != null && denied(player, RegionPolicy.StateRule.VEHICLE_DESTROY,
                event.getVehicle().getLocation())) event.setCancelled(true);
    }

    /** A vehicle is governed by its own rule; an armor stand or an end crystal is placed like a block. */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onEntityPlace(org.bukkit.event.entity.EntityPlaceEvent event) {
        Player player = event.getPlayer();
        if (player == null) return;
        org.bukkit.Location at = event.getEntity().getLocation();
        if (event.getEntity() instanceof org.bukkit.entity.Vehicle
            ? denied(player, RegionPolicy.StateRule.VEHICLE_PLACE, at)
            : placeDenied(player, at)) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onDamage(org.bukkit.event.entity.EntityDamageByEntityEvent event) {
        Player actor = actor(event.getDamager());
        if (actor == null) actor = actor(event.getDamageSource());
        if (actor == null) return;
        RegionPolicy.StateRule action = combatAction(event.getEntity());
        if (action != null && denied(actor, action, event.getEntity().getLocation())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onPotion(org.bukkit.event.entity.PotionSplashEvent event) {
        if (!(event.getPotion().getShooter() instanceof Player player)) return;
        if (denied(player, RegionPolicy.StateRule.POTION_SPLASH,
            event.getPotion().getLocation())) {
            event.setCancelled(true);
            return;
        }
        if (!hasHarmfulEffect(event.getPotion().getEffects())) return;
        for (org.bukkit.entity.LivingEntity target : event.getAffectedEntities()) {
            RegionPolicy.StateRule action = combatAction(target);
            if (action != null && denied(player, action, target.getLocation())) {
                event.setIntensity(target, 0d);
            }
        }
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onAreaEffectCloud(org.bukkit.event.entity.AreaEffectCloudApplyEvent event) {
        Player player = actor(event.getEntity().getSource());
        if (player == null) return;
        if (denied(player, RegionPolicy.StateRule.POTION_SPLASH,
            event.getEntity().getLocation())) {
            event.setCancelled(true);
            return;
        }
        java.util.List<org.bukkit.potion.PotionEffect> effects = new java.util.ArrayList<>(
            event.getEntity().getCustomEffects());
        org.bukkit.potion.PotionType base = event.getEntity().getBasePotionType();
        if (base != null) effects.addAll(base.getPotionEffects());
        if (!hasHarmfulEffect(effects)) return;
        event.getAffectedEntities().removeIf(target -> {
            RegionPolicy.StateRule action = combatAction(target);
            return action != null && denied(player, action, target.getLocation());
        });
    }

    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onTeleport(org.bukkit.event.player.PlayerTeleportEvent event) {
        org.bukkit.Location target = event.getTo();
        if (target == null) return;
        RegionPolicy.StateRule movementAction = teleportAction(event.getCause().name());
        if (movementAction != null && denied(event.getPlayer(), movementAction, target)) {
            event.setCancelled(true);
            return;
        }
        java.util.Set<String> before = java.util.Set.copyOf(runtime.containing(position(event.getFrom())));
        java.util.Set<String> after = java.util.Set.copyOf(runtime.containing(position(target)));
        java.util.Set<String> entered = entered(before, after);
        java.util.Set<String> left = left(before, after);
        if (!entered.isEmpty()
            && denied(event.getPlayer(), RegionPolicy.StateRule.ENTRY, target, entered)) {
            event.setCancelled(true);
            return;
        }
        if (!left.isEmpty()
            && (denied(event.getPlayer(), RegionPolicy.StateRule.EXIT, event.getFrom(), left)
                || denied(event.getPlayer(), RegionPolicy.StateRule.EXIT_VIA_TELEPORT,
                    event.getFrom(), left))) {
            event.setCancelled(true);
        }
    }

    /**
     * Paper's synchronous chat event keeps WorldGuard and Bukkit location reads on the main thread.
     * SEND_CHAT applies at the sender; RECEIVE_CHAT applies independently at each player viewer.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onChat(io.papermc.paper.event.player.ChatEvent event) {
        if (denied(event.getPlayer(), RegionPolicy.StateRule.SEND_CHAT,
            event.getPlayer().getLocation())) {
            event.setCancelled(true);
            return;
        }
        event.viewers().removeIf(viewer -> viewer instanceof Player recipient
            && denied(recipient, RegionPolicy.StateRule.RECEIVE_CHAT, recipient.getLocation()));
    }

    private boolean denied(Player player, RegionPolicy.StateRule action, org.bukkit.Location target) {
        return denied(player, action, target, null);
    }

    private boolean denied(
        Player player,
        RegionPolicy.StateRule action,
        org.bukkit.Location target,
        java.util.Set<String> regionKeys
    ) {
        RegionProvider.Position position = new RegionProvider.Position(
            target.getWorld().getName(), target.getBlockX(), target.getBlockY(), target.getBlockZ());
        RegionAuthorization.Result result = regionKeys == null
            ? authorization.authorize(player.getUniqueId(), action, position)
            : authorization.authorize(player.getUniqueId(), action, position, regionKeys);
        if (result.decision() == RegionAuthorization.Decision.ALLOW) return false;
        RegionPolicy.Message authored = runtime == null
            ? RegionPolicy.Message.inherited()
            : runtime.permissionDenialMessage(result.regionKey(), action);
        if (authored.mode() != RegionPolicy.MessageMode.SILENT) {
            String message = authored.mode() == RegionPolicy.MessageMode.CUSTOM
                ? authored.text() : "You do not have permission to perform this action.";
            player.sendActionBar(net.kyori.adventure.text.Component.text(message));
        }
        if ((result.reason() == RegionAuthorization.Reason.PERMISSION_PROVIDER_UNAVAILABLE
            || result.reason() == RegionAuthorization.Reason.NATIVE_PROVIDER_UNAVAILABLE)
            && shouldLogProviderWarning(result.regionKey(), action, System.currentTimeMillis())) {
            logger.warning("[Theatron] region permission denied: region=" + result.regionKey()
                + " action=" + action + " actor=" + player.getUniqueId()
                + " reason=" + result.reason().name().toLowerCase(java.util.Locale.ROOT));
        }
        return true;
    }

    boolean shouldLogProviderWarning(
        String regionKey,
        RegionPolicy.StateRule action,
        long nowMillis
    ) {
        String key = regionKey + ":" + action;
        Long previous = providerWarningTimes.get(key);
        if (previous != null && nowMillis - previous < 30_000) return false;
        providerWarningTimes.put(key, nowMillis);
        return true;
    }

    private static RegionProvider.Position position(org.bukkit.Location location) {
        return new RegionProvider.Position(location.getWorld().getName(),
            location.getBlockX(), location.getBlockY(), location.getBlockZ());
    }

    static java.util.Set<String> entered(
        java.util.Set<String> before,
        java.util.Set<String> after
    ) {
        java.util.Set<String> entered = new java.util.LinkedHashSet<>(after);
        entered.removeAll(before);
        return java.util.Set.copyOf(entered);
    }

    static java.util.Set<String> left(
        java.util.Set<String> before,
        java.util.Set<String> after
    ) {
        java.util.Set<String> left = new java.util.LinkedHashSet<>(before);
        left.removeAll(after);
        return java.util.Set.copyOf(left);
    }

    static Player actor(org.bukkit.entity.Entity source) {
        if (source instanceof Player player) return player;
        if (source instanceof org.bukkit.entity.Projectile projectile
            && projectile.getShooter() instanceof Player player) return player;
        if (source instanceof org.bukkit.entity.TNTPrimed tnt) return actor(tnt.getSource());
        return null;
    }

    static Player actor(org.bukkit.damage.DamageSource source) {
        return source == null ? null : actor(source.getCausingEntity());
    }

    static Player actor(org.bukkit.projectiles.ProjectileSource source) {
        return source instanceof Player player ? player : null;
    }

    static RegionPolicy.StateRule combatAction(org.bukkit.entity.Entity target) {
        if (target instanceof Player) return RegionPolicy.StateRule.PVP;
        if (target instanceof org.bukkit.entity.Animals) {
            return RegionPolicy.StateRule.DAMAGE_ANIMALS;
        }
        return null;
    }

    static boolean hasHarmfulEffect(
        java.util.Collection<org.bukkit.potion.PotionEffect> effects
    ) {
        return effects.stream().anyMatch(effect -> effect.getType().getCategory()
            == org.bukkit.potion.PotionEffectTypeCategory.HARMFUL);
    }

    static RegionPolicy.StateRule teleportAction(String cause) {
        if ("ENDER_PEARL".equals(cause)) return RegionPolicy.StateRule.ENDER_PEARL;
        if ("CHORUS_FRUIT".equals(cause) || "CONSUMABLE_EFFECT".equals(cause)) {
            return RegionPolicy.StateRule.CHORUS_TELEPORT;
        }
        return null;
    }

}
