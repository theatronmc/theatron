package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import org.bukkit.Location;
import org.bukkit.World;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.function.Supplier;
import java.util.logging.Logger;

/** Converts authored Region populations into the NPC module's provider-neutral v2 deployment. */
final class RegionPopulator {
    private static final String ENTITY_TYPE_PROPERTY = "theatron:npc.identity.entity-type";
    private static final String DEFAULT_ENTITY_TYPE = "minecraft:player";
    private record Profile(double roamChance, int delayMin, int delayMax, double speedFactor) {}
    private static final Map<String, Profile> PROFILES = Map.of(
        "calm", new Profile(.90, 15, 45, .85), "busy", new Profile(1, 0, 12, 1.25),
        "lazy", new Profile(.55, 35, 90, .70), "social", new Profile(.90, 8, 30, 1),
        "sentry", new Profile(.30, 60, 110, 1));
    private static final String[] CHARACTERS = { "calm", "busy", "lazy", "social", "sentry" };

    record Spec(String moduleId, int count, String genericName, String character, String movement,
                String speed, NpcSpec.Goal goal, List<Override> overrides) {
        Spec {
            if (moduleId == null || moduleId.isBlank()) throw new IllegalArgumentException("population module id is required");
            if (goal == null) goal = NpcSpec.Goal.NONE;
        }
    }
    record Override(int index, String name, String skin, JsonObject compiledSkin, String character, String movement,
                    String speed, int pauseSeconds, NpcSpec.Equipment equipment,
                    NpcSpec.Goal goal, NpcSpec.Inventory inventory,
                    NpcSpec.Appearance appearance, Map<String, NpcProvider.PropertyValue> properties,
                    JsonArray patrolWaypoints) {
        Override {
            if (equipment == null) equipment = NpcSpec.Equipment.NONE;
            if (inventory == null) inventory = NpcSpec.Inventory.NONE;
            if (appearance == null) appearance = NpcSpec.Appearance.NONE;
            if (properties == null) properties = Map.of();
        }
        Override(int index, String name, String skin, String character, String movement,
                 String speed, int pauseSeconds, NpcSpec.Equipment equipment,
                 NpcSpec.Goal goal, NpcSpec.Inventory inventory,
                 NpcSpec.Appearance appearance) {
            this(index, name, skin, null, character, movement, speed, pauseSeconds,
                equipment, goal, inventory, appearance, Map.of(), null);
        }
    }
    record Result(int spawned, int removed) {}
    private record Population(World world, List<RuntimeRegion.Vertex> vertices, Spec spec, boolean paused) {}
    private record PopulationOwner(String regionKey, String moduleId) {}
    record Point(int x, int z) {}

    private final Logger logger;
    private final Supplier<NpcProvider> providers;
    private final Map<PopulationOwner, Population> populations = new LinkedHashMap<>();

    RegionPopulator(Logger logger, Supplier<NpcProvider> providers) {
        this.logger = logger;
        this.providers = providers;
    }

    Result populate(String regionKey, World world, List<RuntimeRegion.Vertex> vertices, Spec spec) {
        PopulationOwner owner = new PopulationOwner(regionKey, spec.moduleId());
        Population previous = populations.put(owner,
            new Population(world, List.copyOf(vertices), spec, false));
        int spawned = applyAll();
        return new Result(spawned, previous == null ? 0 : previous.spec().count());
    }

    int removePopulation(String regionKey) {
        int removed = populations.entrySet().stream()
            .filter(entry -> entry.getKey().regionKey().equals(regionKey))
            .mapToInt(entry -> entry.getValue().spec().count()).sum();
        if (removed == 0) return 0;
        populations.keySet().removeIf(owner -> owner.regionKey().equals(regionKey));
        applyAll();
        return removed;
    }

    int pauseWander(String regionKey, boolean paused) {
        int changed = 0;
        for (var entry : List.copyOf(populations.entrySet())) {
            if (!entry.getKey().regionKey().equals(regionKey) || entry.getValue().paused() == paused) continue;
            Population current = entry.getValue();
            populations.put(entry.getKey(), new Population(current.world(), current.vertices(), current.spec(), paused));
            changed += current.spec().count();
        }
        if (changed == 0) return 0;
        applyAll();
        return changed;
    }

    int enforceBounds() { return 0; } // Citizens v2 enforces the authored wander bounds itself.

    void refreshProvider() { applyAll(); }

    private int applyAll() {
        NpcProvider provider = providers.get();
        if (provider == null) {
            logger.warning("[Theatron] Region populations await the npc capability.");
            return 0;
        }
        List<NpcProvider.Definition> definitions = new ArrayList<>();
        List<NpcProvider.Placement> placements = new ArrayList<>();
        for (var entry : populations.entrySet()) append(entry.getKey(), entry.getValue(), definitions, placements);
        NpcProvider.ApplyResult result = provider.replaceOwned("regions",
            new NpcProvider.Deployment(List.copyOf(definitions), List.copyOf(placements)));
        result.warnings().forEach(message -> logger.warning("[Theatron] region population: " + message));
        return result.created() + result.updated();
    }

    private static void append(PopulationOwner owner, Population population,
                               List<NpcProvider.Definition> definitions,
                               List<NpcProvider.Placement> placements) {
        String regionKey = owner.regionKey();
        Spec spec = population.spec();
        int minX = population.vertices().stream().mapToInt(RuntimeRegion.Vertex::x).min().orElse(0);
        int maxX = population.vertices().stream().mapToInt(RuntimeRegion.Vertex::x).max().orElse(0);
        int minZ = population.vertices().stream().mapToInt(RuntimeRegion.Vertex::z).min().orElse(0);
        int maxZ = population.vertices().stream().mapToInt(RuntimeRegion.Vertex::z).max().orElse(0);
        Map<Integer, Override> overrides = new HashMap<>();
        if (spec.overrides() != null) for (Override value : spec.overrides()) if (value != null) overrides.put(value.index(), value);
        int count = clamp(spec.count(), 1, 50);
        for (int index = 0; index < count; index++) {
            Random random = new Random((long) PopulationInhabitantOwnerKey
                .derive(regionKey, owner.moduleId(), index).hashCode() * 1_000_003L + index);
            Override override = overrides.get(index);
            String character = "mixed".equals(spec.character())
                ? CHARACTERS[random.nextInt(CHARACTERS.length)] : value(spec.character(), "calm");
            if (override != null && override.character() != null) character = override.character();
            Profile profile = PROFILES.getOrDefault(character, PROFILES.get("calm"));
            String movement = override != null && override.movement() != null ? override.movement() : value(spec.movement(), "roam");
            boolean roam = !population.paused() && switch (movement) {
                case "idle", "patrol" -> false;
                case "mixed" -> random.nextDouble() < profile.roamChance();
                default -> true;
            };
            double base = speedBase(override != null && override.speed() != null ? override.speed() : spec.speed());
            int pause = override != null && override.pauseSeconds() >= 0
                ? override.pauseSeconds() * 20
                : profile.delayMin() + random.nextInt(Math.max(1, profile.delayMax() - profile.delayMin() + 1));
            String id = PopulationInhabitantOwnerKey.derive(regionKey, owner.moduleId(), index);
            String fallbackName = value(spec.genericName(), "Citizen").trim();
            String name = override != null && override.name() != null && !override.name().isBlank()
                ? override.name() : fallbackName;
            NpcSpec.Goal goal = override != null && override.goal() != null ? override.goal() : spec.goal();
            NpcSpec.Equipment equipment = override == null ? NpcSpec.Equipment.NONE : override.equipment();
            NpcSpec.Inventory inventory = override == null ? NpcSpec.Inventory.NONE : override.inventory();
            NpcSpec.Appearance appearance = override == null ? NpcSpec.Appearance.NONE : override.appearance();
            Map<String, NpcProvider.PropertyValue> properties = properties(
                override == null ? null : override.skin(), override == null ? null : override.compiledSkin(), roam, minX, minZ, maxX, maxZ,
                pause, base * profile.speedFactor(), goal, equipment, inventory, appearance,
                override == null ? Map.of() : override.properties(),
                override == null || !"patrol".equals(movement) ? null : override.patrolWaypoints());
            definitions.add(new NpcProvider.Definition(1, id, name, entityType(properties), "persistent",
                null, goal.respawnEnabled(), goal.respawnSeconds(), properties, List.of(), Map.of()));
            Point point = samplePoint(random, population.vertices(), minX, minZ, maxX, maxZ);
            int x = point.x(), z = point.z();
            int y = population.world().getHighestBlockYAt(x, z) + 1;
            placements.add(new NpcProvider.Placement(id, id, population.world().getName(),
                new NpcProvider.Position(x + .5, (double) y, z + .5, 0, 0), Map.of()));
        }
    }

    /** Deterministic rejection sampling keeps every managed placement inside concave polygons. */
    static Point samplePoint(Random random, List<RuntimeRegion.Vertex> vertices,
                             int minX, int minZ, int maxX, int maxZ) {
        for (int attempt = 0; attempt < 512; attempt++) {
            int x = between(random, minX, maxX), z = between(random, minZ, maxZ);
            if (inside(vertices, x, z)) return new Point(x, z);
        }
        RuntimeRegion.Vertex fallback = vertices.getFirst();
        return new Point(fallback.x(), fallback.z());
    }

    static boolean inside(List<RuntimeRegion.Vertex> vertices, int x, int z) {
        boolean inside = false;
        for (int current = 0, previous = vertices.size() - 1;
             current < vertices.size(); previous = current++) {
            RuntimeRegion.Vertex a = vertices.get(current), b = vertices.get(previous);
            long cross = (long) (b.x() - a.x()) * (z - a.z())
                - (long) (b.z() - a.z()) * (x - a.x());
            if (cross == 0 && x >= Math.min(a.x(), b.x()) && x <= Math.max(a.x(), b.x())
                && z >= Math.min(a.z(), b.z()) && z <= Math.max(a.z(), b.z())) return true;
            boolean crosses = (a.z() > z) != (b.z() > z)
                && x < (double) (b.x() - a.x()) * (z - a.z()) / (b.z() - a.z()) + a.x();
            if (crosses) inside = !inside;
        }
        return inside;
    }

    static Map<String, NpcProvider.PropertyValue> properties(
        String skin, JsonObject compiledSkin, boolean wander, int minX, int minZ, int maxX, int maxZ, int pauseTicks,
        double speed, NpcSpec.Goal goal, NpcSpec.Equipment equipment,
        NpcSpec.Inventory inventory, NpcSpec.Appearance appearance) {
        return properties(skin, compiledSkin, wander, minX, minZ, maxX, maxZ, pauseTicks, speed,
            goal, equipment, inventory, appearance, Map.of(), null);
    }

    static Map<String, NpcProvider.PropertyValue> properties(
        String skin, JsonObject compiledSkin, boolean wander, int minX, int minZ, int maxX, int maxZ, int pauseTicks,
        double speed, NpcSpec.Goal goal, NpcSpec.Equipment equipment,
        NpcSpec.Inventory inventory, NpcSpec.Appearance appearance, Map<String, NpcProvider.PropertyValue> authoredProperties) {
        return properties(skin, compiledSkin, wander, minX, minZ, maxX, maxZ, pauseTicks, speed,
            goal, equipment, inventory, appearance, authoredProperties, null);
    }

    static Map<String, NpcProvider.PropertyValue> properties(
        String skin, JsonObject compiledSkin, boolean wander, int minX, int minZ, int maxX, int maxZ, int pauseTicks,
        double speed, NpcSpec.Goal goal, NpcSpec.Equipment equipment,
        NpcSpec.Inventory inventory, NpcSpec.Appearance appearance,
        Map<String, NpcProvider.PropertyValue> authoredProperties, JsonArray patrolWaypoints) {
        Map<String, NpcProvider.PropertyValue> out = new LinkedHashMap<>();
        if (skin != null && !skin.isBlank()) out.put("theatron:npc.skin.account", value("text", new JsonPrimitive(skin)));
        if (compiledSkin != null) {
            JsonObject signed = new JsonObject();
            signed.addProperty("source", "preset");
            signed.addProperty("cacheKey", string(compiledSkin, "cacheKey"));
            signed.addProperty("model", string(compiledSkin, "model"));
            signed.addProperty("value", string(compiledSkin, "textureValue"));
            signed.addProperty("signature", string(compiledSkin, "textureSignature"));
            out.put("theatron:npc.skin.signed-texture", value("object", signed));
            out.remove("theatron:npc.skin.account");
        }
        out.put("theatron:npc.navigation.speed", value("decimal", new JsonPrimitive(speed)));
        JsonObject movement = new JsonObject(); movement.addProperty("enabled", wander);
        movement.addProperty("pauseSeconds", Math.max(0, pauseTicks) / 20D);
        JsonObject bounds = new JsonObject(); bounds.addProperty("minX", minX); bounds.addProperty("minZ", minZ);
        bounds.addProperty("maxX", maxX); bounds.addProperty("maxZ", maxZ); movement.add("bounds", bounds);
        out.put("theatron:npc.navigation.wander", value("object", movement));
        JsonObject target = new JsonObject(); target.addProperty("stance", goal.stance().name().toLowerCase());
        JsonArray targets = new JsonArray(); goal.targets().forEach(targets::add); target.add("targets", targets);
        target.addProperty("rangeBlocks", goal.rangeBlocks()); target.addProperty("vulnerable", goal.vulnerable());
        target.addProperty("respawnEnabled", goal.respawnEnabled()); target.addProperty("respawnSeconds", goal.respawnSeconds());
        out.put("theatron:npc.combat.target", value("object", target));
        JsonObject armor = new JsonObject(); add(armor, "head", equipment.head()); add(armor, "chest", equipment.chest());
        add(armor, "legs", equipment.legs()); add(armor, "feet", equipment.feet());
        JsonObject hands = new JsonObject(); add(hands, "hand", equipment.hand()); add(hands, "offhand", equipment.offhand());
        out.put("theatron:npc.equipment.armor", value("object", armor));
        out.put("theatron:npc.equipment.hands", value("object", hands));
        JsonArray bag = new JsonArray(); for (NpcSpec.Inventory.Entry item : inventory.entries()) if (item.isPlaceable()) {
            JsonObject row = new JsonObject(); row.addProperty("slot", item.slot()); row.addProperty("key", item.key());
            row.addProperty("amount", item.amount()); bag.add(row);
        }
        out.put("theatron:npc.equipment.inventory", value("list", bag));
        if (appearance.lookClose() != null) out.put("theatron:npc.look-close.enabled", value("boolean", new JsonPrimitive(appearance.lookClose())));
        out.put("theatron:npc.animation.entity-pose", value("text", new JsonPrimitive(appearance.pose().name().toLowerCase())));
        JsonObject nameplate = new JsonObject(); nameplate.addProperty("visible", appearance.nameplate().visible());
        JsonArray lines = new JsonArray(); for (NpcSpec.Appearance.Line line : appearance.nameplate().lines()) {
            JsonObject item = new JsonObject(); item.addProperty("text", line.text()); item.addProperty("color", line.color()); lines.add(item);
        }
        nameplate.add("lines", lines); out.put("theatron:npc.appearance.nameplate", value("object", nameplate));
        out.putAll(authoredProperties);
        if (patrolWaypoints != null && patrolWaypoints.size() >= 2) {
            out.put("theatron:npc.navigation.waypoints", value("list", patrolWaypoints.deepCopy()));
        }
        return Map.copyOf(out);
    }

    private static NpcProvider.PropertyValue value(String type, com.google.gson.JsonElement value) { return new NpcProvider.PropertyValue(type, value); }
    private static String entityType(Map<String, NpcProvider.PropertyValue> properties) {
        NpcProvider.PropertyValue property = properties.get(ENTITY_TYPE_PROPERTY);
        if (property == null || !"namespaced-key".equals(property.type()) || !property.value().isJsonPrimitive())
            return DEFAULT_ENTITY_TYPE;
        String candidate = property.value().getAsString();
        return candidate.matches("[a-z0-9._-]+:[a-z0-9/._-]+") ? candidate : DEFAULT_ENTITY_TYPE;
    }
    private static void add(JsonObject object, String key, String value) { if (value == null) object.add(key, com.google.gson.JsonNull.INSTANCE); else object.addProperty(key, value); }
    private static int between(Random random, int min, int max) { return min >= max ? min : min + random.nextInt(max - min + 1); }
    private static int clamp(int value, int min, int max) { return Math.max(min, Math.min(max, value)); }
    private static String sanitize(String value) { return value.replaceAll("[^a-zA-Z0-9_.-]", "_"); }
    private static String value(String value, String fallback) { return value == null || value.isBlank() ? fallback : value; }
    private static String string(JsonObject value, String key) {
        return value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : "";
    }
    private static double speedBase(String speed) { return "slow".equals(speed) ? .7 : "fast".equals(speed) ? 1.4 : 1; }
}
