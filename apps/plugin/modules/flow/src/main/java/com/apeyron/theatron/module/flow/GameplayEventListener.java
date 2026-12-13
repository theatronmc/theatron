package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.content.ContentProvider;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.entity.EntityPickupItemEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerRespawnEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerItemConsumeEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.inventory.CraftItemEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.ProjectileHitEvent;
import org.bukkit.entity.Projectile;
import org.bukkit.entity.Entity;
import org.bukkit.GameMode;
import org.bukkit.projectiles.ProjectileSource;
import org.bukkit.inventory.EquipmentSlot;

import java.util.LinkedHashMap;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/** Paper adapter for event families with no provider-owned semantic capability. */
final class GameplayEventListener implements Listener {
    private final GameplayEventRouter router;
    private final AtomicLong sequence = new AtomicLong();
    private final String adapterEpoch = UUID.randomUUID().toString();
    private final Supplier<ContentProvider> content;
    private final FlowListener scoped;
    private final Map<UUID, GameMode> gameModes = new HashMap<>();
    private static final NamespacedKey CONTENT_PROJECTILE_RUNTIME = new NamespacedKey("theatron", "mechanic_runtime");
    private static final NamespacedKey CONTENT_PROJECTILE_OBSERVATION_OWNER = new NamespacedKey("theatron", "item_observation_owner");

    GameplayEventListener(GameplayEventRouter router) {
        this(router, () -> null);
    }

    GameplayEventListener(GameplayEventRouter router, Supplier<ContentProvider> content) {
        this(router, content, null);
    }

    GameplayEventListener(GameplayEventRouter router, Supplier<ContentProvider> content, FlowListener scoped) {
        this.router = router;
        this.content = content == null ? () -> null : content;
        this.scoped = scoped;
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onJoin(PlayerJoinEvent event) {
        if (scoped != null) scoped.onJoin(event);
        Player player = event.getPlayer();
        gameModes.put(player.getUniqueId(), player.getGameMode());
        router.emit(new GameplayEventRouter.Occurrence(
            "player-join:" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(),
            GameplayEventRouter.EventType.PLAYER_JOIN,
            player.getUniqueId(),
            player.getLocation(),
            Map.of()));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onRespawn(PlayerRespawnEvent event) {
        if (scoped != null) scoped.onRespawn(event);
        Player player = event.getPlayer();
        router.emit(new GameplayEventRouter.Occurrence(
            "player-respawn:" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(),
            GameplayEventRouter.EventType.PLAYER_RESPAWN,
            player.getUniqueId(),
            event.getRespawnLocation(),
            Map.of()));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockBreak(BlockBreakEvent event) {
        // Content's protection query for a furniture removal is no block break.
        if (event instanceof com.apeyron.theatron.api.content.ContentRemovalPreflight) return;
        if (isContentItem(event.getPlayer().getInventory().getItemInMainHand())) return;
        Player player = event.getPlayer();
        String blockKey = event.getBlock().getType().getKey().toString();
        router.emit(new GameplayEventRouter.Occurrence(
            "block-break:" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(),
            GameplayEventRouter.EventType.BLOCK_BREAK,
            player.getUniqueId(),
            event.getBlock().getLocation(),
            Map.of("blockKey", blockKey)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockPlace(BlockPlaceEvent event) {
        if (isContentItem(event.getItemInHand())) return;
        Player player = event.getPlayer();
        String blockKey = event.getBlockPlaced().getType().getKey().toString();
        router.emit(new GameplayEventRouter.Occurrence(
            "block-place:" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(),
            GameplayEventRouter.EventType.BLOCK_PLACE,
            player.getUniqueId(),
            event.getBlockPlaced().getLocation(),
            Map.of("blockKey", blockKey)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBlockInteraction(PlayerInteractEvent event) {
        if (event.getClickedBlock() == null || event.getHand() != EquipmentSlot.HAND) return;
        if (event.useInteractedBlock() == org.bukkit.event.Event.Result.DENY) return;
        String interaction = switch (event.getAction()) {
            case RIGHT_CLICK_BLOCK -> "right-click";
            case LEFT_CLICK_BLOCK -> "left-click";
            default -> null;
        };
        if (interaction == null) return;
        Player player = event.getPlayer();
        String blockKey = event.getClickedBlock().getType().getKey().toString();
        router.emit(new GameplayEventRouter.Occurrence(
            "block-interaction:" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(),
            GameplayEventRouter.EventType.BLOCK_INTERACTION,
            player.getUniqueId(),
            event.getClickedBlock().getLocation(),
            Map.of("blockKey", blockKey, "interaction", interaction)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onEntityDeath(EntityDeathEvent event) {
        // Player deaths have their own lifecycle and player-vs-player event below.
        // Do not also publish them as generic entity kills.
        if (event.getEntity() instanceof Player) return;
        Player killer = event.getEntity().getKiller();
        if (killer == null) return;
        String entityType = event.getEntityType().getKey().toString();
        UUID entityId = event.getEntity().getUniqueId();
        router.emit(new GameplayEventRouter.Occurrence(
            "entity-kill:" + entityId,
            GameplayEventRouter.EventType.ENTITY_KILL,
            killer.getUniqueId(),
            event.getEntity().getLocation(),
            Map.of("entityType", entityType)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onItemPickup(EntityPickupItemEvent event) {
        if (!(event.getEntity() instanceof Player player)) return;
        org.bukkit.inventory.ItemStack stack = event.getItem().getItemStack();
        if (stack == null || stack.getType().getKey() == null) return;
        Map<String, Object> values = new LinkedHashMap<>();
        String itemKey = canonicalItemKey(stack);
        if (itemKey == null) return;
        values.put("itemKey", itemKey);
        int pickedUp = stack.getAmount() - event.getRemaining();
        if (pickedUp <= 0) return;
        values.put("amount", pickedUp);
        router.emit(new GameplayEventRouter.Occurrence(
            "item-pickup:" + event.getItem().getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet() + ":" + pickedUp,
            GameplayEventRouter.EventType.ITEM_PICKUP,
            player.getUniqueId(),
            player.getLocation(),
            values));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onQuit(PlayerQuitEvent event) {
        if (scoped != null) scoped.onQuit(event);
        gameModes.remove(event.getPlayer().getUniqueId());
        emit("player-quit", GameplayEventRouter.EventType.PLAYER_QUIT, event.getPlayer(), event.getPlayer().getLocation(), Map.of());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDeath(org.bukkit.event.entity.PlayerDeathEvent event) {
        if (scoped != null) scoped.onDeath(event);
        Player player = event.getEntity();
        Map<String, Object> values = new LinkedHashMap<>();
        if (player.getLastDamageCause() != null) values.put("cause", player.getLastDamageCause().getCause().name().toLowerCase(java.util.Locale.ROOT));
        Player killer = player.getKiller();
        if (killer != null) {
            values.put("killer", killer.getUniqueId().toString());
            emit("player-kill-player", GameplayEventRouter.EventType.PLAYER_KILL_PLAYER, killer, player.getLocation(), Map.of("victim", player.getUniqueId().toString()));
        }
        emit("player-death", GameplayEventRouter.EventType.PLAYER_DEATH, player, player.getLocation(), values);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onWorldChange(PlayerChangedWorldEvent event) {
        if (scoped != null) scoped.onWorldChange(event);
        Player player = event.getPlayer();
        emit("player-world-change", GameplayEventRouter.EventType.PLAYER_WORLD_CHANGE, player, player.getLocation(), Map.of("fromWorld", event.getFrom().getName(), "toWorld", player.getWorld().getName()));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onTeleport(PlayerTeleportEvent event) {
        Map<String, Object> values = new LinkedHashMap<>();
        if (event.getFrom().getWorld() != null) values.put("fromWorld", event.getFrom().getWorld().getName());
        if (event.getTo() != null && event.getTo().getWorld() != null) values.put("toWorld", event.getTo().getWorld().getName());
        if (event.getCause() != null) values.put("cause", event.getCause().name().toLowerCase(java.util.Locale.ROOT));
        emit("player-teleport", GameplayEventRouter.EventType.PLAYER_TELEPORT, event.getPlayer(), event.getTo(), values);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onGameModeChange(PlayerGameModeChangeEvent event) {
        Player player = event.getPlayer();
        GameMode previous = gameModes.put(player.getUniqueId(), event.getNewGameMode());
        if (previous == null) previous = player.getGameMode();
        emit("player-gamemode-change", GameplayEventRouter.EventType.PLAYER_GAMEMODE_CHANGE, event.getPlayer(), event.getPlayer().getLocation(), Map.of(
            "previousGameMode", previous.name().toLowerCase(java.util.Locale.ROOT),
            "newGameMode", event.getNewGameMode().name().toLowerCase(java.util.Locale.ROOT)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onHeldSlot(PlayerItemHeldEvent event) {
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("previousSlot", event.getPreviousSlot());
        values.put("newSlot", event.getNewSlot());
        org.bukkit.inventory.ItemStack item = event.getPlayer().getInventory().getItem(event.getNewSlot());
        String itemKey = canonicalItemKey(item);
        if (itemKey != null) values.put("itemKey", itemKey);
        emit("player-held-slot-change", GameplayEventRouter.EventType.PLAYER_HELD_SLOT_CHANGE, event.getPlayer(), event.getPlayer().getLocation(), values);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onConsume(PlayerItemConsumeEvent event) {
        if (isContentItem(event.getItem())) return;
        Map<String, Object> values = new LinkedHashMap<>(itemValues(event.getItem()));
        // Consume event represents one consumed item. ItemStack amount is the
        // pre-consumption stack size, not occurrence quantity.
        values.put("amount", 1);
        if (event.getHand() != null) values.put("hand", event.getHand().name().toLowerCase(java.util.Locale.ROOT));
        emit("item-consume", GameplayEventRouter.EventType.ITEM_CONSUME, event.getPlayer(), event.getPlayer().getLocation(), values);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDrop(PlayerDropItemEvent event) { emit("item-drop", GameplayEventRouter.EventType.ITEM_DROP, event.getPlayer(), event.getPlayer().getLocation(), itemValues(event.getItemDrop().getItemStack())); }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onCraft(CraftItemEvent event) {
        if (!(event.getWhoClicked() instanceof Player player)) return;
        Map<String, Object> values = new LinkedHashMap<>(itemValues(event.getRecipe().getResult()));
        if (event.getRecipe() instanceof org.bukkit.Keyed keyed && keyed.getKey() != null) {
            values.put("recipeKey", keyed.getKey().toString());
        }
        emit("item-craft", GameplayEventRouter.EventType.ITEM_CRAFT, player, player.getLocation(), values);
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onEntityDamage(EntityDamageByEntityEvent event) {
        String entityType = event.getEntityType().getKey().toString();
        boolean contentDamage = event.getDamager() instanceof Player damager
            && isContentItem(damager.getInventory().getItemInMainHand());
        if (event.getDamager() instanceof Player player) {
            if (contentDamage) return;
            Map<String, Object> values = new LinkedHashMap<>();
            values.put("entityType", entityType); values.put("amount", event.getFinalDamage());
            String weapon = canonicalItemKey(player.getInventory().getItemInMainHand());
            if (weapon != null) values.put("weapon", weapon);
            emit("player-hit-entity", GameplayEventRouter.EventType.PLAYER_HIT_ENTITY, player, event.getEntity().getLocation(), values);
        }
        if (event.getEntity() instanceof Player player && !contentDamage) emit("player-damaged", GameplayEventRouter.EventType.PLAYER_DAMAGED, player, player.getLocation(), Map.of("attacker", event.getDamager().getType().getKey().toString(), "amount", event.getFinalDamage(), "cause", event.getCause().name().toLowerCase(java.util.Locale.ROOT)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onEnvironmentalDamage(EntityDamageEvent event) {
        if (event instanceof EntityDamageByEntityEvent || !(event.getEntity() instanceof Player player)) return;
        emit("player-damaged", GameplayEventRouter.EventType.PLAYER_DAMAGED, player, player.getLocation(), Map.of(
            "amount", event.getFinalDamage(),
            "cause", event.getCause().name().toLowerCase(java.util.Locale.ROOT)));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onProjectileHit(ProjectileHitEvent event) {
        if (event.isCancelled()) return;
        // Observation ownership survives Content attribution retirement. Legacy action tags
        // remain excluded until their separate interpreter migration is complete.
        Projectile projectile = event.getEntity();
        if (isContentProjectile(projectile) || !(projectile.getShooter() instanceof Player player)) return;
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("projectile", projectileKey(projectile));
        Location location = projectile.getLocation();
        if (event.getHitBlock() != null) {
            values.put("blockKey", event.getHitBlock().getType().getKey().toString());
            location = event.getHitBlock().getLocation().add(.5, .5, .5);
            emit("projectile-hit-block", GameplayEventRouter.EventType.PROJECTILE_HIT_BLOCK, player, location, values);
        }
        if (event.getHitEntity() != null) {
            Map<String, Object> entityValues = new LinkedHashMap<>();
            entityValues.put("projectile", projectileKey(projectile));
            entityValues.put("entityType", event.getHitEntity().getType().getKey().toString());
            emit("projectile-hit-entity", GameplayEventRouter.EventType.PROJECTILE_HIT_ENTITY, player,
                event.getHitEntity().getLocation(), entityValues);
        }
    }

    /** Physical equipment changes only; Content owns custom-item observations. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onEquipment(io.papermc.paper.event.entity.EntityEquipmentChangedEvent event) {
        if (!(event.getEntity() instanceof Player player) || !player.isOnline() || player.isDead()) return;
        for (var entry : event.getEquipmentChanges().entrySet()) {
            String slot = switch (entry.getKey()) {
                case HAND -> "main_hand";
                case OFF_HAND -> "off_hand";
                case HEAD -> "head";
                case CHEST -> "chest";
                case LEGS -> "legs";
                case FEET -> "feet";
                default -> null;
            };
            if (slot == null) continue;
            EquipmentSnapshot before = equipment(entry.getValue().oldItem());
            EquipmentSnapshot after = equipment(entry.getValue().newItem());
            if (java.util.Objects.equals(before, after)) continue;
            if (before != null && !before.content()) emitEquipment(player, "item-unequip", GameplayEventRouter.EventType.ITEM_UNEQUIP, before.key(), slot);
            if (after != null && !after.content()) emitEquipment(player, "item-equip", GameplayEventRouter.EventType.ITEM_EQUIP, after.key(), slot);
        }
    }

    private EquipmentSnapshot equipment(org.bukkit.inventory.ItemStack stack) {
        if (stack == null || stack.getType().isAir() || stack.getAmount() <= 0) return null;
        String key = canonicalItemKey(stack);
        return key == null ? null : new EquipmentSnapshot(key, isContentItem(stack));
    }

    private void emitEquipment(Player player, String id, GameplayEventRouter.EventType type, String itemKey, String slot) {
        emit(id, type, player, player.getLocation(), Map.of("itemKey", itemKey, "amount", 1, "equipmentSlot", slot));
    }

    private static boolean isContentProjectile(Projectile projectile) {
        return projectile != null && (projectile.getPersistentDataContainer().has(CONTENT_PROJECTILE_OBSERVATION_OWNER)
            || projectile.getPersistentDataContainer().has(CONTENT_PROJECTILE_RUNTIME, org.bukkit.persistence.PersistentDataType.STRING));
    }

    private static String projectileKey(Projectile projectile) {
        if (projectile == null || projectile.getType() == null) return "minecraft:unknown";
        return projectile.getType().getKey() == null
            ? projectile.getType().name().toLowerCase(java.util.Locale.ROOT)
            : projectile.getType().getKey().toString();
    }

    private Map<String, Object> itemValues(org.bukkit.inventory.ItemStack stack) {
        String itemKey = canonicalItemKey(stack);
        if (itemKey == null) return Map.of();
        return Map.of("itemKey", itemKey, "amount", stack.getAmount());
    }

    private String canonicalItemKey(org.bukkit.inventory.ItemStack stack) {
        if (stack == null) return null;
        com.apeyron.theatron.api.content.ContentProvider provider = content.get();
        if (provider != null) {
            String custom = provider.itemKey(stack);
            if (custom != null && provider.itemKeys().contains(custom)) return custom;
        }
        return stack.getType().getKey() == null ? null : stack.getType().getKey().toString();
    }

    private boolean isContentItem(org.bukkit.inventory.ItemStack stack) {
        ContentProvider provider = content.get();
        if (provider == null || stack == null) return false;
        String key = provider.itemKey(stack);
        return key != null && provider.itemKeys().contains(key);
    }

    private void emit(String id, GameplayEventRouter.EventType type, Player player, Location location, Map<String, ?> values) {
        router.emit(new GameplayEventRouter.Occurrence(id + ":" + player.getUniqueId() + ":" + adapterEpoch + ":" + sequence.incrementAndGet(), type, player.getUniqueId(), location, values));
    }

    private record EquipmentSnapshot(String key, boolean content) {}
}
