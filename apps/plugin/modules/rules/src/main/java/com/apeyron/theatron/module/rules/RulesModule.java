package com.apeyron.theatron.module.rules;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.bukkit.Bukkit;
import org.bukkit.Difficulty;
import org.bukkit.GameMode;
import org.bukkit.GameRule;
import org.bukkit.Location;
import org.bukkit.World;
import net.kyori.adventure.text.Component;

/**
 * Version-aware server settings feature.
 *
 * <p>The Paper runtime is the catalog authority: no gamerule list is copied into this module.
 * Network callbacks only parse and schedule; every World/Bukkit mutation happens through the
 * kernel-owned main-thread seam (ADR-0012).
 */
public final class RulesModule implements TheatronModule {
    private ModuleContext context;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        RulesRuntime runtime = new RulesRuntime(context.logger());
        context.capabilities().provide(
            com.apeyron.theatron.api.rules.ServerSettingsRuntime.CAPABILITY, runtime);
        context.runtimeMaterializers().register(
            new ServerSettingsMaterializer(runtime, context.mainThread(), context.logger()));
        context.frames().on("server.settings.catalog.request", ignored -> reportCatalog());
        context.frames().on("server.settings.apply", this::scheduleApply);
        reportCatalog();
        context.logger().info("Theatron module enabled: rules");
    }

    @Override
    public void onDisable() {
        context.logger().info("Theatron module disabled: rules");
    }

    private void reportCatalog() {
        context.mainThread().execute(() -> {
            World world = mainWorld();
            JsonObject payload = new JsonObject();
            payload.addProperty("minecraftVersion", Bukkit.getMinecraftVersion());
            if (world != null) payload.addProperty("world", world.getKey().toString());

            JsonArray rules = new JsonArray();
            for (GameRule<?> rule : GameRule.values()) {
                Object currentValue = null;
                if (world != null) {
                    try {
                        currentValue = world.getGameRuleValue(rule);
                    } catch (IllegalArgumentException unavailableOnThisRuntime) {
                        // The API jar may expose a rule introduced after the running server.
                        // The runtime world is authoritative, so omit it from this catalog.
                        continue;
                    }
                }
                JsonObject item = new JsonObject();
                item.addProperty("key", rule.getName());
                item.addProperty("valueType", valueType(rule));
                if (world != null) addScalar(item, "currentValue", currentValue);
                rules.add(item);
            }
            payload.add("gameRules", rules);
            context.send("server.settings.catalog", payload);
        });
    }

    private void scheduleApply(JsonObject frame) {
        JsonObject payload = frame.has("payload") && frame.get("payload").isJsonObject()
            ? frame.getAsJsonObject("payload") : frame;
        ParsedSettings parsed = ParsedSettings.from(payload);
        context.mainThread().execute(() -> apply(parsed));
    }

    private void apply(ParsedSettings settings) {
        World world = mainWorld();
        JsonObject payload = new JsonObject();
        JsonArray applied = new JsonArray();
        JsonArray unchanged = new JsonArray();
        JsonArray unsupported = new JsonArray();
        JsonArray invalid = new JsonArray();
        JsonArray staged = new JsonArray();

        if (world == null) {
            payload.addProperty("error", "no_main_world");
            context.send("server.settings.applied", payload);
            return;
        }

        if (settings.difficulty != null) {
            try {
                Difficulty next = Difficulty.valueOf(settings.difficulty.toUpperCase(Locale.ROOT));
                if (world.getDifficulty() == next) unchanged.add("difficulty");
                else { world.setDifficulty(next); applied.add("difficulty"); }
            } catch (IllegalArgumentException e) { invalid.add("difficulty"); }
        }
        if (settings.defaultGameMode != null) {
            try {
                GameMode next = GameMode.valueOf(settings.defaultGameMode.toUpperCase(Locale.ROOT));
                if (Bukkit.getDefaultGameMode() == next) unchanged.add("defaultGameMode");
                else { Bukkit.setDefaultGameMode(next); applied.add("defaultGameMode"); }
            } catch (IllegalArgumentException e) { invalid.add("defaultGameMode"); }
        }
        if (settings.pvp != null) {
            if (world.getPVP() == settings.pvp) unchanged.add("pvp");
            else { world.setPVP(settings.pvp); applied.add("pvp"); }
        }

        settings.gameRules.forEach((key, value) -> {
            GameRule<?> rule = GameRule.getByName(key);
            if (rule == null) { unsupported.add(key); return; }
            if (!matches(rule, value)) { invalid.add(key); return; }
            Object before;
            try {
                before = world.getGameRuleValue(rule);
            } catch (IllegalArgumentException unavailableOnThisRuntime) {
                unsupported.add(key);
                return;
            }
            if (value.equals(before)) unchanged.add(key);
            else if (setRule(world, rule, value)) applied.add(key);
            else invalid.add(key);
        });
        applyOperational(world, settings.operationalSettings, applied, unchanged, invalid, staged);

        payload.add("applied", applied);
        payload.add("unchanged", unchanged);
        payload.add("unsupported", unsupported);
        payload.add("invalid", invalid);
        payload.add("staged", staged);
        payload.add("projection", settings.toJson());
        context.send("server.settings.applied", payload);
        reportCatalog();
    }

    private static World mainWorld() {
        return Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
    }

    private static void applyOperational(
        World world, JsonObject settings, JsonArray applied, JsonArray unchanged, JsonArray invalid,
        JsonArray staged
    ) {
        if (settings.isEmpty()) return;
        boolean whitelist = bool(settings, "whitelistEnabled", Bukkit.hasWhitelist());
        if (Bukkit.hasWhitelist() == whitelist) unchanged.add("whitelistEnabled");
        else { Bukkit.setWhitelist(whitelist); applied.add("whitelistEnabled"); }
        boolean enforce = bool(settings, "enforceWhitelist", Bukkit.isWhitelistEnforced());
        if (Bukkit.isWhitelistEnforced() == enforce) unchanged.add("enforceWhitelist");
        else { Bukkit.setWhitelistEnforced(enforce); applied.add("enforceWhitelist"); }
        int maxPlayers = integer(settings, "maxPlayers", Bukkit.getMaxPlayers());
        if (Bukkit.getMaxPlayers() == maxPlayers) unchanged.add("maxPlayers");
        else { Bukkit.setMaxPlayers(maxPlayers); applied.add("maxPlayers"); }
        int view = integer(settings, "viewDistance", world.getViewDistance());
        if (view < 3 || view > 32) invalid.add("viewDistance");
        else if (view == world.getViewDistance()) unchanged.add("viewDistance");
        else { world.setViewDistance(view); applied.add("viewDistance"); }
        int simulation = integer(settings, "simulationDistance", world.getSimulationDistance());
        if (simulation < 3 || simulation > 32) invalid.add("simulationDistance");
        else if (simulation == world.getSimulationDistance()) unchanged.add("simulationDistance");
        else { world.setSimulationDistance(simulation); applied.add("simulationDistance"); }
        JsonObject spawn = object(settings, "spawn");
        if (spawn != null) {
            world.setSpawnLocation(new Location(world, number(spawn, "x", 0), number(spawn, "y", 64),
                number(spawn, "z", 0), (float) number(spawn, "yaw", 0), (float) number(spawn, "pitch", 0)));
            applied.add("spawn");
        }
        JsonObject border = object(settings, "worldBorder");
        if (border != null) {
            var target = world.getWorldBorder();
            target.setCenter(number(border, "centerX", target.getCenter().getX()),
                number(border, "centerZ", target.getCenter().getZ()));
            target.setSize(number(border, "size", target.getSize()));
            target.setWarningDistance(integer(border, "warningDistance", target.getWarningDistance()));
            target.setWarningTime(integer(border, "warningTime", target.getWarningTime()));
            applied.add("worldBorder");
        }
        if (settings.has("entityBroadcastRangePercentage")) staged.add("entityBroadcastRangePercentage");
        if (Bukkit.hasWhitelist() && Bukkit.isWhitelistEnforced()) {
            Bukkit.getOnlinePlayers().stream().filter(p -> !p.isWhitelisted() && !p.isOp())
                .forEach(p -> p.kick(Component.text("You are not on this server's allowlist.")));
        }
    }

    private static JsonObject object(JsonObject source, String key) {
        return source.has(key) && source.get(key).isJsonObject() ? source.getAsJsonObject(key) : null;
    }
    private static boolean bool(JsonObject source, String key, boolean fallback) {
        try { return source.has(key) ? source.get(key).getAsBoolean() : fallback; }
        catch (RuntimeException e) { return fallback; }
    }
    private static int integer(JsonObject source, String key, int fallback) {
        try { return source.has(key) ? source.get(key).getAsInt() : fallback; }
        catch (RuntimeException e) { return fallback; }
    }
    private static double number(JsonObject source, String key, double fallback) {
        try { return source.has(key) ? source.get(key).getAsDouble() : fallback; }
        catch (RuntimeException e) { return fallback; }
    }
    private static String string(JsonObject source, String key) {
        try { return source.has(key) ? source.get(key).getAsString() : ""; }
        catch (RuntimeException e) { return ""; }
    }

    private static String valueType(GameRule<?> rule) {
        return Boolean.class.equals(rule.getType()) ? "boolean" : "integer";
    }

    private static boolean matches(GameRule<?> rule, Object value) {
        return rule.getType().isInstance(value);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static boolean setRule(World world, GameRule<?> rule, Object value) {
        return world.setGameRule((GameRule) rule, value);
    }

    private static void addScalar(JsonObject target, String key, Object value) {
        if (value instanceof Boolean b) target.addProperty(key, b);
        else if (value instanceof Number n) target.addProperty(key, n);
    }

    private static final class ParsedSettings {
        private final String difficulty;
        private final String defaultGameMode;
        private final Boolean pvp;
        private final Map<String, Object> gameRules;
        private final JsonObject operationalSettings;

        private ParsedSettings(
            String difficulty, String defaultGameMode, Boolean pvp, Map<String, Object> gameRules,
            JsonObject operationalSettings
        ) {
            this.difficulty = difficulty;
            this.defaultGameMode = defaultGameMode;
            this.pvp = pvp;
            this.gameRules = gameRules;
            this.operationalSettings = operationalSettings;
        }

        private static ParsedSettings from(JsonObject payload) {
            String difficulty = string(payload, "difficulty");
            String gameMode = string(payload, "defaultGameMode");
            Boolean pvp = scalarBoolean(payload.get("pvp"));
            Map<String, Object> values = new LinkedHashMap<>();
            JsonObject rules = payload.has("gameRules") && payload.get("gameRules").isJsonObject()
                ? payload.getAsJsonObject("gameRules") : new JsonObject();
            for (Map.Entry<String, JsonElement> entry : rules.entrySet()) {
                // Sprint-12 compatibility: pvp used to live inside gameRules even though it is
                // World#setPVP, not a Minecraft gamerule.
                if (entry.getKey().equals("pvp")) {
                    if (pvp == null) pvp = scalarBoolean(entry.getValue());
                    continue;
                }
                Object value = scalar(entry.getValue());
                if (value != null) values.put(entry.getKey(), value);
            }
            JsonObject operational = payload.has("operationalSettings")
                && payload.get("operationalSettings").isJsonObject()
                ? payload.getAsJsonObject("operationalSettings") : new JsonObject();
            return new ParsedSettings(difficulty, gameMode, pvp, values, operational);
        }

        private JsonObject toJson() {
            JsonObject result = new JsonObject();
            if (difficulty != null) result.addProperty("difficulty", difficulty);
            if (defaultGameMode != null) result.addProperty("defaultGameMode", defaultGameMode);
            if (pvp != null) result.addProperty("pvp", pvp);
            JsonObject rules = new JsonObject();
            gameRules.forEach((key, value) -> addScalar(rules, key, value));
            result.add("gameRules", rules);
            result.add("operationalSettings", operationalSettings.deepCopy());
            return result;
        }

        private static String string(JsonObject source, String key) {
            JsonElement value = source.get(key);
            return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                ? value.getAsString() : null;
        }

        private static Boolean scalarBoolean(JsonElement value) {
            Object scalar = scalar(value);
            return scalar instanceof Boolean b ? b : null;
        }

        private static Object scalar(JsonElement value) {
            if (value == null || !value.isJsonPrimitive()) return null;
            JsonPrimitive primitive = value.getAsJsonPrimitive();
            if (primitive.isBoolean()) return primitive.getAsBoolean();
            if (primitive.isNumber()) {
                double number = primitive.getAsDouble();
                if (number >= Integer.MIN_VALUE && number <= Integer.MAX_VALUE
                    && number == Math.rint(number)) return (int) number;
            }
            return null;
        }
    }
}
