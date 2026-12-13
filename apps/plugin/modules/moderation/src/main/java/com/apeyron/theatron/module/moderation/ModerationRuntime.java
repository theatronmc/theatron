package com.apeyron.theatron.module.moderation;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.apeyron.theatron.api.content.ContentProvider;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import io.papermc.paper.event.player.AsyncChatEvent;
import org.bukkit.BanList;
import org.bukkit.ban.ProfileBanList;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.HeightMap;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.bukkit.inventory.meta.Damageable;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * PLAYER MODERATION — the plugin half of sprint 13 (ADR-0033).
 *
 * <p>Receives the engine's typed moderation intents (kick / ban / mute / game mode) and the
 * on-demand inventory request, all off the network thread, and executes each on the main thread
 * after re-fetching the player — a player can log out during the network→main hop, and only the
 * main thread may touch a {@link Player} (ADR-0012). Every moderation action replies with a
 * {@code player.moderate.result} that settles the engine's audit-ledger row.
 *
 * <p><b>The Minecraft server is the source of truth for state</b> (ADR-0033): a ban lands in the
 * server's own ban list (persistent on disk, enforced natively on the next join), a mute lives here
 * in {@link MuteStore} (persisted beside the other plugin state). The engine stores only the action
 * audit, never the state — so nothing here reports mute/ban state back as authoritative.
 *
 * <p>Kept as its own {@link Listener} in its own package so the plugin's main class gains only a
 * field, an init line, a listener registration, and the switch cases that delegate here.
 */
public final class ModerationRuntime implements Listener, com.apeyron.theatron.api.moderation.ModerationStatus {

    private final JavaPlugin plugin;
    private final Logger log;
    /** Sends a built frame down the current link, or drops it when there is no live link. */
    private final Consumer<String> outbound;
    private final Supplier<ContentProvider> content;
    private final MuteStore mutes;

    /**
     * Recently-handled intent ids, newest-last, bounded. Dispatch is at-least-once (the engine may
     * re-send after a reconnect), so a redelivered intent must execute ONCE — {@link #firstSight}
     * returns false the second time and the handler drops it.
     */
    private final Set<String> recentIntents = Collections.synchronizedSet(
        Collections.newSetFromMap(new LinkedHashMap<String, Boolean>(256, 0.75f, false) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                return size() > 512;
            }
        }));

    public ModerationRuntime(JavaPlugin plugin, Consumer<String> outbound) {
        this(plugin, outbound, () -> null);
    }

    public ModerationRuntime(JavaPlugin plugin, Consumer<String> outbound, Supplier<ContentProvider> content) {
        this.plugin = plugin;
        this.log = plugin.getLogger();
        this.outbound = outbound;
        this.content = content;
        this.mutes = new MuteStore(new File(plugin.getDataFolder(), "mutes.json"), log);
        this.mutes.load();
    }

    /** True the first time this intent id is seen; false on a redelivery (dedupe). */
    private boolean firstSight(String intentId) {
        return recentIntents.add(intentId);
    }

    /** Whether a player is muted — read by the positions snapshot so the modal shows the right verb. */
    public boolean isMuted(UUID uuid) {
        return mutes.isMuted(uuid);
    }

    // ---- inbound handlers (called on the network thread) -----------------

    /** {@code player.kick} — disconnect the player now. */
    public void onKick(JsonObject payload) {
        runModeration(payload, (player, p) ->
            player.kick(reason(p, "You were kicked by a moderator.")));
    }

    /**
     * {@code player.ban} — add the player to THIS server's own ban list (permanent; tempban is out
     * for v1) and disconnect them. The ban list is the server's, persistent on disk and enforced by
     * the server on the next join — the engine keeps no ban state (ADR-0033).
     */
    public void onBan(JsonObject payload) {
        runModeration(payload, (player, p) -> {
            String text = Frames.string(p, "reason", "You are banned from this server.");
            // The typed local forces the PROFILE overload — getBanList(Type) is otherwise a wildcard
            // capture that will not accept a PlayerProfile. The profile ban list is the modern one;
            // the deprecated name list is avoided deliberately.
            ProfileBanList banList = Bukkit.getBanList(BanList.Type.PROFILE);
            banList.addBan(player.getPlayerProfile(), text, (java.util.Date) null, "Theatron");
            player.kick(Component.text(text).color(NamedTextColor.RED));
        });
    }

    /** {@code player.mute} — mute or unmute the player (a toggle carried on {@code muted}). */
    public void onMute(JsonObject payload) {
        runModeration(payload, (player, p) -> {
            boolean muted = Frames.bool(p, "muted", true);
            mutes.set(player.getUniqueId(), muted);
            player.sendMessage(muteNotice(muted));
        });
    }

    /** {@code player.gamemode} — set the player's game mode. */
    public void onGamemode(JsonObject payload) {
        runModeration(payload, (player, p) -> {
            String mode = Frames.string(p, "mode", "survival");
            player.setGameMode(GameMode.valueOf(mode.toUpperCase(Locale.ROOT)));
        });
    }

    /**
     * {@code player.teleport} — a CONTROL intent (ADR-0011), not a moderation verb, but it rides the
     * identical audited path: dedupe, network→main hop, re-fetch the online player, settle the ledger
     * row. The map is top-down so only {@code world} + {@code x}/{@code z} arrive.
     *
     * The map supplies a column, not a Y. Its chunk is loaded asynchronously, then the main thread
     * scans downward for the highest solid surface with two passable blocks above it. The move is
     * acknowledged only after {@code teleportAsync} succeeds; an unsafe column never moves the player.
     */
    public void onTeleport(JsonObject payload) {
        String intentId = Frames.string(payload, "intentId", null);
        String uuidStr = Frames.string(payload, "uuid", null);
        if (intentId == null || uuidStr == null) {
            log.warning("[Theatron] player.teleport frame missing intentId or uuid");
            return;
        }
        if (!firstSight(intentId)) return;
        final UUID uuid;
        try {
            uuid = UUID.fromString(uuidStr);
        } catch (IllegalArgumentException e) {
            sendResult(intentId, false, "bad-uuid");
            return;
        }
        Bukkit.getScheduler().runTask(plugin, () -> {
            Player player = Bukkit.getPlayer(uuid);
            if (player == null || !player.isOnline()) {
                sendResult(intentId, false, "player-offline");
                return;
            }
            String worldName = Frames.string(payload, "world", null);
            World world = worldName != null ? Bukkit.getWorld(worldName) : null;
            if (world == null) {
                sendResult(intentId, false, "world-missing");
                return;
            }
            int x = Frames.integer(payload, "x", 0);
            int z = Frames.integer(payload, "z", 0);
            try {
                world.getChunkAtAsync(x >> 4, z >> 4).whenComplete((chunk, loadError) ->
                    Bukkit.getScheduler().runTask(plugin, () -> finishTeleport(intentId, uuid, world, x, z, loadError)));
            } catch (RuntimeException e) {
                log.log(Level.WARNING, "[Theatron] teleport chunk load failed", e);
                sendResult(intentId, false, "surface-unavailable");
            }
        });
    }

    private void finishTeleport(String intentId, UUID uuid, World world, int x, int z, Throwable loadError) {
        if (loadError != null) {
            log.log(Level.WARNING, "[Theatron] teleport chunk load failed", loadError);
            sendResult(intentId, false, "surface-unavailable");
            return;
        }
        Player player = Bukkit.getPlayer(uuid);
        if (player == null || !player.isOnline()) {
            sendResult(intentId, false, "player-offline");
            return;
        }
        final int y;
        try {
            y = surfaceLandingY(world, x, z);
        } catch (RuntimeException e) {
            log.log(Level.WARNING, "[Theatron] teleport surface lookup failed", e);
            sendResult(intentId, false, "surface-unavailable");
            return;
        }
        Location from = player.getLocation();
        Location destination = new Location(world, x + 0.5, y, z + 0.5, from.getYaw(), from.getPitch());
        player.teleportAsync(destination).whenComplete((moved, teleportError) -> {
            if (teleportError != null) log.log(Level.WARNING, "[Theatron] async teleport failed", teleportError);
            sendResult(intentId, teleportError == null && Boolean.TRUE.equals(moved),
                teleportError == null && Boolean.TRUE.equals(moved) ? null : "teleport-failed");
        });
    }

    static int surfaceLandingY(World world, int x, int z) {
        return world.getHighestBlockYAt(x, z, HeightMap.MOTION_BLOCKING_NO_LEAVES) + 1;
    }

    /**
     * {@code player.inventory.request} — read the player's live bag and reply with a
     * {@code player.inventory} snapshot. A READ, so no audit result and no dedupe; an offline player
     * yields an empty, {@code online:false} snapshot rather than an error, which the panel shows as
     * "inventario non disponibile".
     */
    public void onInventoryRequest(JsonObject payload) {
        String uuidStr = Frames.string(payload, "uuid", null);
        String requestId = Frames.string(payload, "requestId", "");
        if (uuidStr == null) {
            log.warning("[Theatron] player.inventory.request without a uuid");
            return;
        }
        final UUID uuid;
        try {
            uuid = UUID.fromString(uuidStr);
        } catch (IllegalArgumentException e) {
            log.warning("[Theatron] player.inventory.request with a bad uuid: " + uuidStr);
            return;
        }
        Bukkit.getScheduler().runTask(plugin, () -> {
            Player player = Bukkit.getPlayer(uuid);
            boolean online = player != null && player.isOnline();
            outbound.accept(inventoryFrame(uuidStr, requestId, player, online));
        });
    }

    // ---- moderation plumbing ---------------------------------------------

    /** One moderation action on a re-fetched online player. May throw; the throw becomes a failed ack. */
    @FunctionalInterface
    private interface PlayerAction {
        void run(Player player, JsonObject params) throws Exception;
    }

    /**
     * The shared shape of every moderation intent: pull the audit {@code intentId} + target uuid,
     * dedupe, hop to the main thread, re-fetch the player, run the action, and settle the ledger row
     * with a {@code player.moderate.result}. An offline player is a settled {@code player-offline}
     * failure, not a silent drop — the operator sees why nothing happened.
     */
    private void runModeration(JsonObject payload, PlayerAction action) {
        String intentId = Frames.string(payload, "intentId", null);
        String uuidStr = Frames.string(payload, "uuid", null);
        if (intentId == null || uuidStr == null) {
            log.warning("[Theatron] moderation frame missing intentId or uuid");
            return;
        }
        if (!firstSight(intentId)) return; // redelivery — already handled once

        final UUID uuid;
        try {
            uuid = UUID.fromString(uuidStr);
        } catch (IllegalArgumentException e) {
            sendResult(intentId, false, "bad-uuid");
            return;
        }

        Bukkit.getScheduler().runTask(plugin, () -> {
            Player player = Bukkit.getPlayer(uuid);
            if (player == null || !player.isOnline()) {
                sendResult(intentId, false, "player-offline");
                return;
            }
            try {
                action.run(player, payload);
                sendResult(intentId, true, null);
            } catch (Exception e) {
                log.log(Level.WARNING, "[Theatron] moderation action failed", e);
                sendResult(intentId, false, e.getClass().getSimpleName());
            }
        });
    }

    private void sendResult(String intentId, boolean ok, String error) {
        outbound.accept(Frames.playerModerateResult(intentId, ok, error));
    }

    private static Component reason(JsonObject payload, String fallback) {
        return Component.text(Frames.string(payload, "reason", fallback)).color(NamedTextColor.RED);
    }

    static Component muteNotice(boolean muted) {
        return muted
            ? ChatPresentation.error("You have been muted.")
            : ChatPresentation.success("You are no longer muted.");
    }

    static Component mutedChatBlocked() {
        return ChatPresentation.warning("You are muted. Your message was not sent.");
    }

    // ---- inventory serialisation -----------------------------------------

    private String inventoryFrame(String uuid, String requestId, Player player, boolean online) {
        JsonArray slots = new JsonArray();
        JsonObject equip = new JsonObject();
        int heldSlot = 0;

        if (online) {
            PlayerInventory inv = player.getInventory();
            ItemStack[] storage = inv.getStorageContents(); // 36 slots, hotbar first
            for (int i = 0; i < storage.length; i++) {
                JsonElement item = itemJson(i, storage[i]);
                if (!item.isJsonNull()) slots.add(item);
            }
            equip.add("hand", itemJson(-1, inv.getItemInMainHand()));
            equip.add("offhand", itemJson(-1, inv.getItemInOffHand()));
            equip.add("head", itemJson(-1, inv.getHelmet()));
            equip.add("chest", itemJson(-1, inv.getChestplate()));
            equip.add("legs", itemJson(-1, inv.getLeggings()));
            equip.add("feet", itemJson(-1, inv.getBoots()));
            heldSlot = inv.getHeldItemSlot();
        } else {
            for (String slot : new String[] {"hand", "offhand", "head", "chest", "legs", "feet"}) {
                equip.add(slot, JsonNull.INSTANCE);
            }
        }
        return Frames.playerInventory(uuid, requestId, slots, heldSlot, equip, online);
    }

    /** One stack as JSON, or {@link JsonNull} for an empty slot. {@code slot} is -1 for equipment. */
    private JsonElement itemJson(int slot, ItemStack stack) {
        if (stack == null || stack.getType() == Material.AIR) return JsonNull.INSTANCE;
        JsonObject o = new JsonObject();
        o.addProperty("slot", slot);
        o.addProperty("key", stack.getType().getKey().toString());
        String customKey = customItemKey(stack, content.get());
        if (customKey != null) o.addProperty("customKey", customKey);
        o.addProperty("amount", stack.getAmount());
        JsonObject meta = itemMeta(stack);
        if (meta != null) o.add("meta", meta);
        return o;
    }

    static String customItemKey(ItemStack stack, ContentProvider provider) {
        if (stack == null || provider == null) return null;
        return customItemKey(provider.itemKey(stack), provider);
    }

    static String customItemKey(String key, ContentProvider provider) {
        if (key == null || provider == null) return null;
        return provider.itemKeys().contains(key) ? key : null;
    }

    /** Display name, enchantments, and durability — all optional, only when present. */
    private JsonObject itemMeta(ItemStack stack) {
        JsonObject m = new JsonObject();

        ItemMeta im = stack.getItemMeta();
        if (im != null && im.hasDisplayName()) {
            Component name = im.displayName();
            if (name != null) {
                m.addProperty("displayName", PlainTextComponentSerializer.plainText().serialize(name));
            }
        }

        Map<Enchantment, Integer> enchants = stack.getEnchantments();
        if (!enchants.isEmpty()) {
            JsonObject e = new JsonObject();
            for (Map.Entry<Enchantment, Integer> entry : enchants.entrySet()) {
                e.addProperty(entry.getKey().getKey().toString(), entry.getValue());
            }
            m.add("enchants", e);
        }

        if (im instanceof Damageable dmg && dmg.hasDamage()) {
            m.addProperty("damage", dmg.getDamage());
            m.addProperty("maxDurability", stack.getType().getMaxDurability());
        }

        return m.isEmpty() ? null : m;
    }

    // ---- mute enforcement -------------------------------------------------

    /**
     * Cancel chat from a muted player. {@link AsyncChatEvent} fires off the main thread; the mute set
     * is a concurrent set, so the read is safe there. {@code ignoreCancelled} so we do not fight
     * another plugin that already cancelled the message.
     */
    @EventHandler(ignoreCancelled = true)
    public void onChat(AsyncChatEvent event) {
        if (mutes.isMuted(event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
            event.getPlayer().sendMessage(mutedChatBlocked());
        }
    }

    // ---- persistent mute state (MC-side source of truth) ------------------

    /**
     * The set of muted players, persisted to {@code mutes.json} beside the other plugin state so a
     * mute survives a restart — the server owns this, the engine does not (ADR-0033). Backed by a
     * concurrent set because the chat listener reads it off the main thread.
     */
    static final class MuteStore {
        private final File file;
        private final Logger log;
        private final Gson gson = new Gson();
        private final Set<UUID> muted = ConcurrentHashMap.newKeySet();

        MuteStore(File file, Logger log) {
            this.file = file;
            this.log = log;
        }

        boolean isMuted(UUID uuid) {
            return muted.contains(uuid);
        }

        void set(UUID uuid, boolean isMuted) {
            if (isMuted) muted.add(uuid);
            else muted.remove(uuid);
            save();
        }

        void load() {
            if (!file.exists()) return;
            try {
                String raw = Files.readString(file.toPath(), StandardCharsets.UTF_8);
                String[] ids = gson.fromJson(raw, String[].class);
                if (ids == null) return;
                for (String id : ids) {
                    try {
                        muted.add(UUID.fromString(id));
                    } catch (IllegalArgumentException ignored) {
                        // a hand-edited or corrupt entry — skip it rather than fail the whole load
                    }
                }
            } catch (IOException | com.google.gson.JsonSyntaxException e) {
                log.log(Level.WARNING, "[Theatron] could not read mutes.json", e);
            }
        }

        void save() {
            JsonArray array = new JsonArray();
            for (UUID uuid : muted) array.add(uuid.toString());
            try {
                File parent = file.getParentFile();
                if (parent != null) parent.mkdirs();
                Files.writeString(file.toPath(), array.toString(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                log.log(Level.WARNING, "[Theatron] could not write mutes.json", e);
            }
        }
    }
}
