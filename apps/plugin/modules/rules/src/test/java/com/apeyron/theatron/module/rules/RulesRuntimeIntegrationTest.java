package com.apeyron.theatron.module.rules;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.google.gson.JsonObject;
import java.util.logging.Logger;
import org.bukkit.Bukkit;
import org.bukkit.Difficulty;
import org.bukkit.GameMode;
import org.bukkit.GameRule;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

final class RulesRuntimeIntegrationTest {
    private ServerMock server;
    private WorldMock world;

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        world = new WorldMock() {
            private int viewDistance = 10, simulationDistance = 10;
            @Override public int getViewDistance() { return viewDistance; }
            @Override public void setViewDistance(int value) { viewDistance = value; }
            @Override public int getSimulationDistance() { return simulationDistance; }
            @Override public void setSimulationDistance(int value) { simulationDistance = value; }
        };
        server.addWorld(world);
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void moduleOwnedRuntimeAppliesProtectedServerSettings() {
        JsonObject settings = new JsonObject();
        settings.addProperty("difficulty", "hard");
        settings.addProperty("defaultGameMode", "adventure");
        JsonObject rules = new JsonObject();
        rules.addProperty("pvp", false);
        rules.addProperty("keepInventory", true);
        rules.addProperty("doDaylightCycle", false);
        rules.addProperty("doWeatherCycle", false);
        rules.addProperty("doMobSpawning", false);
        rules.addProperty("mobGriefing", false);
        settings.add("rules", rules);
        JsonObject operational = new JsonObject();
        operational.addProperty("whitelistEnabled", true);
        operational.addProperty("maxPlayers", 12);
        settings.add("operationalSettings", operational);

        RulesRuntime runtime = new RulesRuntime(Logger.getLogger("rules-module-test"));
        runtime.replace(settings);

        assertEquals(Difficulty.HARD, world.getDifficulty());
        assertEquals(GameMode.ADVENTURE, Bukkit.getDefaultGameMode());
        assertFalse(world.getPVP());
        assertEquals(true, world.getGameRuleValue(GameRule.KEEP_INVENTORY));
        assertEquals(false, world.getGameRuleValue(GameRule.DO_DAYLIGHT_CYCLE));
        assertEquals(false, world.getGameRuleValue(GameRule.DO_WEATHER_CYCLE));
        assertEquals(false, world.getGameRuleValue(GameRule.DO_MOB_SPAWNING));
        assertEquals(false, world.getGameRuleValue(GameRule.MOB_GRIEFING));
        assertEquals(12, server.getMaxPlayers());
        assertEquals("hard", runtime.snapshot().get("difficulty").getAsString());
    }
}
