package com.apeyron.theatron.module.content;

import org.bukkit.GameRule;
import org.bukkit.World;

/** paper-1.21 family: the game rules the furniture night skip reads, under their 1.21 names. */
final class ContentWorldRules {
    private ContentWorldRules() {}

    static boolean daylightCycle(World world) { return value(world.getGameRuleValue(GameRule.DO_DAYLIGHT_CYCLE), true); }

    static boolean weatherCycle(World world) { return value(world.getGameRuleValue(GameRule.DO_WEATHER_CYCLE), true); }

    static int sleepingPercentage(World world) { return value(world.getGameRuleValue(GameRule.PLAYERS_SLEEPING_PERCENTAGE), 100); }

    private static <T> T value(T value, T vanilla) { return value == null ? vanilla : value; }
}
