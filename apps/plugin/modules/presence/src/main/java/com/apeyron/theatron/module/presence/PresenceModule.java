package com.apeyron.theatron.module.presence;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.moderation.ModerationStatus;
import com.apeyron.theatron.api.npc.NpcProvider;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.attribute.Attribute;
import org.bukkit.entity.Player;

/** Entry point for the presence module jar. */
public final class PresenceModule implements TheatronModule {
    private ModuleContext context;
    private volatile NpcProvider npcs;
    private volatile ModerationStatus moderation;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        context.capabilities().watch(NpcProvider.CAPABILITY, provider -> npcs = provider, () -> npcs = null);
        context.capabilities().watch(
            ModerationStatus.CAPABILITY, status -> moderation = status, () -> moderation = null);
        context.mainThread().repeating(40, 40, this::broadcast);
        context.logger().info("Theatron module enabled: presence");
    }

    // Player#isOnGround is deprecated because the client reports it. That is good enough for its only
    // reader: the Studio NPC picker's "standing here" hint, which the creator confirms by eye.
    @SuppressWarnings("deprecation")
    private void broadcast() {
        JsonArray players = new JsonArray();
        for (Player player : Bukkit.getOnlinePlayers()) {
            var location = player.getLocation();
            String chestplate = ArmorIcon.bestChestplateKey(
                player.getInventory().getHelmet(), player.getInventory().getChestplate(),
                player.getInventory().getLeggings(), player.getInventory().getBoots());
            players.add(new PlayerPositionEntry(
                player.getName(), player.getUniqueId().toString(),
                location.getWorld() == null ? "" : location.getWorld().getName(),
                location.getBlockX(), location.getBlockY(), location.getBlockZ(), location.getYaw(),
                player.getHealth(), attribute(player, Attribute.MAX_HEALTH, 20),
                (int) Math.round(attribute(player, Attribute.ARMOR, 0)), chestplate,
                player.getGameMode().name().toLowerCase(java.util.Locale.ROOT),
                player.getPing(), player.getFoodLevel(), player.getLevel(), player.isFlying(),
                player.isSneaking(), player.isOnGround(), player.isOp(),
                moderation != null && moderation.isMuted(player.getUniqueId())).toJson());
        }
        JsonObject playerPayload = new JsonObject(); playerPayload.add("players", players);
        context.send("player.positions", playerPayload);

        JsonArray positions = new JsonArray();
        NpcProvider provider = npcs;
        if (provider != null) for (NpcProvider.LivePosition npc : provider.livePositions()) {
            JsonObject value = new JsonObject();
            if (npc.key() != null) value.addProperty("key", npc.key());
            value.addProperty("name", npc.name()); value.addProperty("world", npc.world());
            value.addProperty("x", npc.x()); value.addProperty("y", npc.y()); value.addProperty("z", npc.z());
            value.addProperty("yaw", npc.yaw()); if (npc.skin() != null) value.addProperty("skin", npc.skin());
            value.addProperty("health", npc.health()); value.addProperty("maxHealth", npc.maxHealth());
            value.addProperty("armor", npc.armor());
            if (npc.chestplate() != null) value.addProperty("chestplate", npc.chestplate());
            positions.add(value);
        }
        JsonObject npcPayload = new JsonObject(); npcPayload.add("npcs", positions);
        context.send("npc.positions", npcPayload);
    }

    private static double attribute(Player player, Attribute attribute, double fallback) {
        var value = player.getAttribute(attribute);
        return value == null ? fallback : value.getValue();
    }

    @Override
    public void onDisable() {
        context.logger().info("Theatron module disabled: presence");
    }
}
