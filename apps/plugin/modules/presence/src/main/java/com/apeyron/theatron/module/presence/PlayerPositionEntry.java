package com.apeyron.theatron.module.presence;

import com.google.gson.JsonObject;

/**
 * One entry of the {@code player.positions} frame, as plain values. Built from a live {@code Player} on
 * the main thread by {@link PresenceModule}; kept free of Bukkit so the wire shape is testable without a
 * server. Every field here is read by the web map, the player roster or the NPC picker (Sprint 185 reads
 * {@code y} and {@code onGround} to place an NPC where a player stands).
 */
record PlayerPositionEntry(
    String name, String uuid, String world, int x, int y, int z, float yaw,
    double health, double maxHealth, int armor, String chestplate, String gamemode,
    int ping, int foodLevel, int xpLevel, boolean flying, boolean sneaking, boolean onGround,
    boolean op, boolean muted) {

    JsonObject toJson() {
        JsonObject value = new JsonObject();
        value.addProperty("name", name); value.addProperty("uuid", uuid);
        value.addProperty("world", world);
        value.addProperty("x", x); value.addProperty("y", y); value.addProperty("z", z);
        value.addProperty("yaw", yaw);
        value.addProperty("health", health); value.addProperty("maxHealth", maxHealth);
        value.addProperty("armor", armor);
        if (chestplate != null) value.addProperty("chestplate", chestplate);
        value.addProperty("gamemode", gamemode);
        value.addProperty("ping", ping); value.addProperty("foodLevel", foodLevel);
        value.addProperty("xpLevel", xpLevel); value.addProperty("flying", flying);
        value.addProperty("sneaking", sneaking); value.addProperty("onGround", onGround);
        value.addProperty("op", op); value.addProperty("muted", muted);
        return value;
    }
}
