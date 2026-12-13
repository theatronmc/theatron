package com.apeyron.theatron.module.rules;

import com.apeyron.theatron.api.rules.ServerSettingsRuntime;
import com.google.gson.JsonObject;
import java.util.Locale;
import java.util.Map;
import java.util.logging.Logger;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.Difficulty;
import org.bukkit.GameMode;
import org.bukkit.GameRule;
import org.bukkit.Location;
import org.bukkit.World;

/** Module-owned typed server-settings runtime; no command dispatch or reflection. */
final class RulesRuntime implements ServerSettingsRuntime {
    private final Logger logger;
    private JsonObject lastSettings = new JsonObject();

    RulesRuntime(Logger logger) {
        this.logger = logger;
    }

    @Override
    public void replace(JsonObject settings) {
        World world = Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
        if (world == null) throw new IllegalStateException("Nessun mondo Minecraft caricato.");
        JsonObject normalized = normalize(settings);
        apply(world, DeployedRules.fromJson(normalized));
        lastSettings = normalized.deepCopy();
    }

    @Override
    public JsonObject snapshot() {
        return lastSettings.deepCopy();
    }

    private void apply(World world, DeployedRules rules) {
        applyDifficulty(world, rules.difficulty());
        applyDefaultGameMode(rules.defaultGameMode());
        for (Map.Entry<String, Object> entry : rules.gameRules().entrySet()) {
            if (entry.getKey().equals("pvp") && entry.getValue() instanceof Boolean value) {
                world.setPVP(value);
                continue;
            }
            GameRule<?> rule = gameRule(entry.getKey());
            if (rule == null) {
                logger.warning("[Theatron] unsupported gamerule: " + entry.getKey());
                continue;
            }
            if (!rule.getType().isInstance(entry.getValue())) {
                logger.warning("[Theatron] invalid gamerule type: " + entry.getKey());
                continue;
            }
            setRule(world, rule, entry.getValue());
        }
        applyOperational(world, rules.operationalSettings());
    }

    /** Keep the panel's fixed settings bound to native rules on each supported Paper target. */
    private static GameRule<?> gameRule(String key) {
        return switch (key) {
            case "keepInventory" -> GameRule.KEEP_INVENTORY;
            case "doDaylightCycle" -> GameRule.DO_DAYLIGHT_CYCLE;
            case "doWeatherCycle" -> GameRule.DO_WEATHER_CYCLE;
            case "doMobSpawning" -> GameRule.DO_MOB_SPAWNING;
            case "mobGriefing" -> GameRule.MOB_GRIEFING;
            default -> GameRule.getByName(key);
        };
    }

    private void applyOperational(World world, JsonObject settings) {
        if (settings.isEmpty()) return;
        Bukkit.setWhitelist(bool(settings, "whitelistEnabled", Bukkit.hasWhitelist()));
        Bukkit.setWhitelistEnforced(bool(
            settings, "enforceWhitelist", Bukkit.isWhitelistEnforced()));
        Bukkit.setMaxPlayers(integer(settings, "maxPlayers", Bukkit.getMaxPlayers()));
        world.setViewDistance(integer(settings, "viewDistance", world.getViewDistance()));
        world.setSimulationDistance(integer(
            settings, "simulationDistance", world.getSimulationDistance()));
        JsonObject spawn = object(settings, "spawn");
        if (spawn != null) {
            world.setSpawnLocation(new Location(
                world,
                number(spawn, "x", 0),
                number(spawn, "y", 64),
                number(spawn, "z", 0),
                (float) number(spawn, "yaw", 0),
                (float) number(spawn, "pitch", 0)));
        }
        JsonObject border = object(settings, "worldBorder");
        if (border != null) {
            var target = world.getWorldBorder();
            target.setCenter(
                number(border, "centerX", target.getCenter().getX()),
                number(border, "centerZ", target.getCenter().getZ()));
            target.setSize(number(border, "size", target.getSize()));
            target.setWarningDistance(integer(
                border, "warningDistance", target.getWarningDistance()));
            target.setWarningTime(integer(border, "warningTime", target.getWarningTime()));
        }
        if (Bukkit.hasWhitelist() && Bukkit.isWhitelistEnforced()) {
            Bukkit.getOnlinePlayers().stream()
                .filter(player -> !player.isWhitelisted() && !player.isOp())
                .forEach(player -> player.kick(Component.text("You are not on this server's allowlist.")));
        }
        logger.info("[Theatron] live server settings applied; entity broadcast range is restart-only.");
    }

    private void applyDifficulty(World world, String value) {
        if (value == null) return;
        try { world.setDifficulty(Difficulty.valueOf(value.toUpperCase(Locale.ROOT))); }
        catch (IllegalArgumentException error) {
            logger.warning("[Theatron] unknown difficulty " + value);
        }
    }

    private void applyDefaultGameMode(String value) {
        if (value == null) return;
        try { Bukkit.setDefaultGameMode(GameMode.valueOf(value.toUpperCase(Locale.ROOT))); }
        catch (IllegalArgumentException error) {
            logger.warning("[Theatron] unknown gamemode " + value);
        }
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static void setRule(World world, GameRule<?> rule, Object value) {
        world.setGameRule((GameRule) rule, value);
    }

    private static JsonObject object(JsonObject source, String key) {
        return source.has(key) && source.get(key).isJsonObject()
            ? source.getAsJsonObject(key) : null;
    }

    private static JsonObject normalize(JsonObject settings) {
        JsonObject normalized = settings.deepCopy();
        if (!normalized.has("gameRules")
            && normalized.has("rules")
            && normalized.get("rules").isJsonObject()) {
            normalized.add("gameRules", normalized.getAsJsonObject("rules").deepCopy());
        }
        return normalized;
    }

    private static boolean bool(JsonObject source, String key, boolean fallback) {
        try { return source.has(key) ? source.get(key).getAsBoolean() : fallback; }
        catch (RuntimeException error) { return fallback; }
    }

    private static int integer(JsonObject source, String key, int fallback) {
        try { return source.has(key) ? source.get(key).getAsInt() : fallback; }
        catch (RuntimeException error) { return fallback; }
    }

    private static double number(JsonObject source, String key, double fallback) {
        try { return source.has(key) ? source.get(key).getAsDouble() : fallback; }
        catch (RuntimeException error) { return fallback; }
    }

    private static String string(JsonObject source, String key, String fallback) {
        try { return source.has(key) ? source.get(key).getAsString() : fallback; }
        catch (RuntimeException error) { return fallback; }
    }

}
