package com.apeyron.theatron.module.content;

import org.bukkit.GameRules;
import org.bukkit.World;

/** paper-26 family: the game rules the furniture night skip reads, under their 26.x names ({@code GameRules}; the old
 * {@code GameRule} aliases are deprecated for removal). */
final class ContentWorldRules {
    private ContentWorldRules() {}

    static boolean daylightCycle(World world) { return value(world.getGameRuleValue(GameRules.ADVANCE_TIME), true); }

    static boolean weatherCycle(World world) { return value(world.getGameRuleValue(GameRules.ADVANCE_WEATHER), true); }

    static int sleepingPercentage(World world) { return value(world.getGameRuleValue(GameRules.PLAYERS_SLEEPING_PERCENTAGE), 100); }

    private static <T> T value(T value, T vanilla) { return value == null ? vanilla : value; }
}
