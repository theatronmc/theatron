package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Directional;
import org.bukkit.block.data.MultipleFacing;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.StringJoiner;
import java.util.TreeMap;

import static com.apeyron.theatron.module.content.ContentContractValues.invalid;

/**
 * The shapes that stand on the block below them and depend on it: a {@code string} block backed by a tripwire and a
 * {@code chorus} block backed by a chorus plant, both placed on the floor; the profile must allow that support. The
 * fingerprint names only what nothing native rewrites: a tripwire's {@code powered} (pressed only by an entity inside, whose
 * {@code EntityInsideBlockEvent} Content cancels for owned cells) and {@code disarmed} (set by shears inside an accepted break).
 * Connections, every chorus face and a tripwire's {@code attached} (a hook writes it without an event) are tolerated: only a
 * {@code BlockPhysicsEvent} could see them. A chorus plant vanilla thinks unsupported goes through {@code BlockDestroyEvent},
 * which Content cancels for an owned cell and answers with its own support rule ({@link ContentBlockSupport}).
 */
final class ContentBlockSupportShapes {
    private record Rules(String backing, Set<String> nativeProperties, Map<String, Set<String>> declarable,
                         Set<String> fingerprinted, boolean collides, boolean instantBreak) {}

    private static final Map<ContentBlockProfile.Shape, Rules> RULES = Map.of(
        ContentBlockProfile.Shape.STRING, new Rules("minecraft:tripwire",
            Set.of("attached", "disarmed", "east", "north", "powered", "south", "west"),
            Map.of("disarmed", Set.of("false", "true")), Set.of("disarmed", "powered"), false, true),
        ContentBlockProfile.Shape.CHORUS, new Rules("minecraft:chorus_plant",
            Set.of("down", "east", "north", "south", "up", "west"), Map.of(), Set.of(), true, false));

    private static final List<BlockFace> HORIZONTAL = List.of(BlockFace.NORTH, BlockFace.EAST, BlockFace.SOUTH, BlockFace.WEST);

    private ContentBlockSupportShapes() {}

    static boolean dependsOnSupport(ContentBlockProfile.Shape shape) { return RULES.containsKey(shape); }

    /** Whether a native block could be a support-dependent instance's backing: a tripwire or a chorus plant. */
    static boolean supportBacking(Material material) {
        return material == Material.TRIPWIRE || material == Material.CHORUS_PLANT;
    }

    static boolean backs(String key) {
        return RULES.values().stream().anyMatch(rules -> rules.backing().equals(key));
    }

    /** What a placement writes from the neighbours: tolerated, never declared; a tripwire's {@code attached} is a hook's alone. */
    static Set<String> connections(ContentBlockProfile.Shape shape) {
        return switch (shape) {
            case STRING -> Set.of("east", "north", "south", "west");
            case CHORUS -> Set.of("down", "east", "north", "south", "up", "west");
            default -> Set.of();
        };
    }

    /** Why {@code material} cannot back {@code shape} here, or null: its one backing, the states it needs, a usable hardness. */
    static String backingProblem(ContentBlockProfile.Shape shape, Material material) {
        Rules rules = RULES.get(shape);
        if (!rules.backing().equals(material.getKey().toString()))
            return "a " + shape.wireName() + " block is backed by " + rules.backing() + " only";
        if (!ContentBlockProfileContract.properties(material).equals(rules.nativeProperties()))
            return "it does not have the native states a " + shape.wireName() + " block needs";
        double hardness = material.asBlockType().getHardness();
        if (rules.instantBreak() ? hardness != 0 : !(hardness > 0))
            return "it does not break " + (rules.instantBreak() ? "at once" : "in time") + ", as a " + shape.wireName() + " block needs";
        return null;
    }

    /** What the shape lets a profile say: its declared state, the floor face, a declared support, and (string) hardness 0. */
    static void validateShape(RuntimeResourceView resource, JsonObject config, String path, ContentBlockProfile.Shape shape)
        throws InvalidRuntimeResourceException {
        Rules rules = RULES.get(shape);
        JsonObject state = config.getAsJsonObject("state");
        for (String property : state.keySet()) {
            Set<String> values = rules.declarable().get(property);
            if (values == null)
                throw invalid(resource, path + ".state." + property, "a " + shape.wireName() + " block cannot declare " + property
                    + ": neighbours, hooks or entities set it");
            if (!values.contains(state.get(property).getAsString()))
                throw invalid(resource, path + ".state." + property, "a " + shape.wireName() + " block's " + property
                    + " must be one of " + String.join(", ", new java.util.TreeSet<>(values)));
        }
        JsonObject faces = config.getAsJsonObject("faces");
        if (!faces.get("floor").getAsBoolean() || faces.get("wall").getAsBoolean() || faces.get("ceiling").getAsBoolean())
            throw invalid(resource, path + ".faces", "a " + shape.wireName() + " block stands on its support: only the floor face");
        boolean declared = false;
        for (JsonElement filter : config.getAsJsonArray("supportFilters"))
            declared |= "allow".equals(filter.getAsJsonObject().get("effect").getAsString());
        if (!declared)
            throw invalid(resource, path + ".supportFilters", "a " + shape.wireName()
                + " block depends on its support: at least one allow filter must name it");
        if (!rules.instantBreak()) return;
        JsonArray breakRules = config.getAsJsonArray("breakRules");
        for (int index = 0; index < breakRules.size(); index++) {
            requireInstant(resource, breakRules.get(index).getAsJsonObject(), path + ".breakRules[" + index + "]", shape);
        }
        if (config.has("breakFallback")) requireInstant(resource, config.getAsJsonObject("breakFallback"), path + ".breakFallback", shape);
    }

    private static void requireInstant(RuntimeResourceView resource, JsonObject outcome, String path, ContentBlockProfile.Shape shape)
        throws InvalidRuntimeResourceException {
        if (outcome.get("hardness").getAsDouble() != 0)
            throw invalid(resource, path + ".hardness", "a " + shape.wireName() + " block breaks at once, as its backing does:"
                + " hardness must be 0");
    }

    static void requireRecord(ContentBlockProfile.Shape shape, String backing, Map<String, String> state,
                              Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> filters,
                              ContentBlockProfile.Breaking breaking) {
        Rules rules = RULES.get(shape);
        if (rules == null) return;
        if (!rules.backing().equals(backing))
            throw new IllegalArgumentException("A " + shape.wireName() + " block is backed by " + rules.backing() + " only");
        state.forEach((property, value) -> {
            Set<String> values = rules.declarable().get(property);
            if (values == null || !values.contains(value))
                throw new IllegalArgumentException("A " + shape.wireName() + " block cannot declare " + property + "=" + value);
        });
        if (!faces.equals(Set.of(ContentBlockProfile.Face.FLOOR)))
            throw new IllegalArgumentException("A " + shape.wireName() + " block stands on its support: only the floor face");
        if (filters.stream().noneMatch(filter -> filter.effect() == ContentBlockProfile.Effect.ALLOW))
            throw new IllegalArgumentException("A " + shape.wireName() + " block declares its support with an allow filter");
        if (rules.instantBreak() && (breaking.rules().stream().anyMatch(rule -> rule.outcome().hardness() != 0)
            || breaking.fallback().filter(outcome -> outcome.hardness() != 0).isPresent()))
            throw new IllegalArgumentException("A " + shape.wireName() + " block breaks at once: hardness must be 0");
    }

    /** What an instance of this profile is recorded as: its backing and the properties nothing may rewrite. */
    static String fingerprint(ContentBlockProfile profile) {
        String data = nativeData(profile).getAsString();
        Rules rules = RULES.get(profile.shape());
        if (rules == null) return data;
        Map<String, String> kept = new TreeMap<>(properties(data));
        kept.keySet().retainAll(rules.fingerprinted());
        return render(blockKey(data), kept);
    }

    /** Whether {@code observed} is the block {@code fingerprint} records: the same block, every named property equal. */
    static boolean holds(String fingerprint, BlockData observed) {
        String data = observed.getAsString();
        if (data.equals(fingerprint)) return true;
        if (!blockKey(data).equals(blockKey(fingerprint))) return false;
        Map<String, String> actual = properties(data);
        for (var named : properties(fingerprint).entrySet()) {
            if (!named.getValue().equals(actual.get(named.getKey()))) return false;
        }
        return true;
    }

    /** The native block a placement writes: the declared state, joined to its neighbours as vanilla's own placement would. */
    static BlockData placementData(ContentBlockProfile profile, Block target) {
        BlockData data = nativeData(profile);
        if (!dependsOnSupport(profile.shape()) || !(data instanceof MultipleFacing facing)) return data;
        for (BlockFace face : facing.getAllowedFaces()) {
            facing.setFace(face, connects(profile.shape(), face, target.getRelative(face)));
        }
        return data;
    }

    /** The backing with the profile's declared state, every other property at the backing's default. */
    private static BlockData nativeData(ContentBlockProfile profile) {
        Material material = Objects.requireNonNull(Material.matchMaterial(profile.backing()), "backing");
        return profile.state().isEmpty() ? material.createBlockData() : Bukkit.createBlockData(profile.nativeData());
    }

    private static boolean connects(ContentBlockProfile.Shape shape, BlockFace face, Block neighbour) {
        Material type = neighbour.getType();
        if (shape == ContentBlockProfile.Shape.STRING) {
            if (!HORIZONTAL.contains(face)) return false;
            return type == Material.TRIPWIRE || type == Material.TRIPWIRE_HOOK
                && neighbour.getBlockData() instanceof Directional hook && hook.getFacing() == face.getOppositeFace();
        }
        return type == Material.CHORUS_PLANT || type == Material.CHORUS_FLOWER || face == BlockFace.DOWN && type == Material.END_STONE;
    }

    /** Whether {@code support} supports an instance: the filters decide, and the support must be there (not air, not moving). */
    static boolean supports(ContentBlockProfile profile, Block support) {
        Material type = support.getType();
        if (dependsOnSupport(profile.shape()) && (type.isAir() || type == Material.MOVING_PISTON)) return false;
        return profile.allowsSupport(type.getKey().toString());
    }

    /** Whether an entity standing in the cell refuses a placement: not for a tripwire, which has no collision, as in vanilla. */
    static boolean collides(ContentBlockProfile profile) {
        Rules rules = RULES.get(profile.shape());
        return rules == null || rules.collides();
    }

    static String blockKey(String data) {
        int open = data.indexOf('[');
        return open < 0 ? data : data.substring(0, open);
    }

    static Map<String, String> properties(String data) {
        Map<String, String> properties = new TreeMap<>();
        int open = data.indexOf('[');
        if (open < 0 || !data.endsWith("]")) return properties;
        for (String entry : data.substring(open + 1, data.length() - 1).split(",")) {
            int equals = entry.indexOf('=');
            if (equals > 0) properties.put(entry.substring(0, equals), entry.substring(equals + 1));
        }
        return properties;
    }

    static String render(String key, Map<String, String> properties) {
        if (properties.isEmpty()) return key;
        StringJoiner joiner = new StringJoiner(",", key + "[", "]");
        properties.forEach((property, value) -> joiner.add(property + "=" + value));
        return joiner.toString();
    }
}
