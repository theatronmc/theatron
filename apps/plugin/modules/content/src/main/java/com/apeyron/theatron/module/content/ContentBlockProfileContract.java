package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Material;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

/**
 * The plugin half of the {@code theatron:block} contract. Projection publishes every field and the shared TS
 * validator has checked its shape; this checks it again and adds what only the exact target knows: whether the
 * backing is a block that can back the shape, and which native state properties it has.
 */
final class ContentBlockProfileContract {
    private static final Set<String> FIELDS = Set.of("shape", "orientation", "backing", "state", "faces", "supportFilters", "breakRules",
        "breakFallback", "interactions", "nativeUse", "mergeable", "physics", "light", "states", "initialState");
    /** A binding's {@code set} or {@code toggle} is {@link ContentBlockStates}'s. */
    private static final Set<String> INTERACTION_FIELDS = Set.of("id", "click", "sneaking", "set", "toggle");
    private static final Set<String> CLICKS = Arrays.stream(ContentBlockProfile.Click.values())
        .map(ContentBlockProfile.Click::wireName).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> SNEAKING = Arrays.stream(ContentBlockProfile.Sneaking.values())
        .map(ContentBlockProfile.Sneaking::wireName).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> NATIVE_USES = Arrays.stream(ContentBlockProfile.NativeUse.values())
        .map(ContentBlockProfile.NativeUse::wireName).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> ORIENTATIONS = Arrays.stream(ContentBlockProfile.Orientation.values())
        .map(ContentBlockProfile.Orientation::wireName).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> RULE_FIELDS = Set.of("tool", "hardness", "toolDamage", "silkTouch", "drops");
    private static final Set<String> OUTCOME_FIELDS = Set.of("hardness", "toolDamage", "silkTouch", "drops");
    private static final Set<String> TOOL_KINDS = Set.of("class", "material", "tag");
    private static final Set<String> DROP_FIELDS = Set.of("item", "material", "amountMin", "amountMax", "chance", "silkTouch", "fortune");
    private static final Set<String> SILK_TOUCH_REQUIREMENTS = Set.of("required", "forbidden", "either");
    private static final List<String> FACES = List.of("floor", "wall", "ceiling");
    private static final Set<String> SHAPES = Arrays.stream(ContentBlockProfile.Shape.values())
        .map(ContentBlockProfile.Shape::wireName).collect(Collectors.toUnmodifiableSet());
    /** The other world forms a block Item cannot also be. */
    private static final Set<String> EXCLUSIVE = Set.of("theatron:furniture", "theatron:backpack");
    private static final Pattern PROPERTY = Pattern.compile("[a-z0-9_]{1,32}");

    private ContentBlockProfileContract() {}

    static void validate(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, FIELDS);
        String shapeName = string(resource, config, "shape", path + ".shape", 16);
        oneOf(resource, shapeName, path + ".shape", SHAPES);
        ContentBlockProfile.Shape shape = ContentBlockProfile.Shape.valueOf(shapeName.toUpperCase(Locale.ROOT));
        if (!shape.available()) throw invalid(resource, path + ".shape", "block shape is not available yet: " + shapeName);
        String orientationName = string(resource, config, "orientation", path + ".orientation", 16);
        oneOf(resource, orientationName, path + ".orientation", ORIENTATIONS);
        ContentBlockProfile.Orientation orientation = ContentBlockProfile.Orientation.valueOf(orientationName.toUpperCase(Locale.ROOT));
        if (!ContentBlockShapes.orientations(shape).contains(orientation))
            throw invalid(resource, path + ".orientation", "a " + shapeName + " block is not placed with orientation " + orientationName);
        String described = shape == ContentBlockProfile.Shape.FULL && orientation != ContentBlockProfile.Orientation.FIXED
            ? "full " + orientationName : shapeName;
        // A string or chorus block depends on its support; ContentBlockSupportShapes holds its own rules.
        boolean supported = ContentBlockSupportShapes.dependsOnSupport(shape);

        String backing = namespaced(resource, path + ".backing", string(resource, config, "backing", path + ".backing", 128));
        Material material = Material.matchMaterial(backing);
        if (!backing.startsWith("minecraft:") || material == null || material.isLegacy() || !material.isBlock() || material.isAir())
            throw invalid(resource, path + ".backing", "backing is not a block on this exact target");
        // Every shape: Paper raises no event when a hoe tills a block, so no guard could keep an owned cell from changing.
        if (ContentBlockProfile.TILLABLE_BACKINGS.contains(backing))
            throw invalid(resource, path + ".backing", "a hoe tills this backing without any event to guard: " + backing);
        if (ContentBlockProfile.GOLEM_HEAD_BACKINGS.contains(backing))
            throw invalid(resource, path + ".backing", "a golem pattern takes this backing out of the world without any event to guard: "
                + backing);
        // Each shape's own backing rule, native states and hardness included.
        String unfit = ContentBlockShapes.backingProblem(shape, orientation, material);
        if (unfit != null)
            throw invalid(resource, path + ".backing", "backing cannot back a " + described + " custom block on this exact target: " + unfit);
        // Break timing scales the backing's own hardness: an unbreakable backing (bedrock) or one broken at once could never be
        // timed, and bedrock operations must never reach an owned instance. A string's hardness is its own shape rule, above.
        if (!supported && !(material.asBlockType().getHardness() > 0))
            throw invalid(resource, path + ".backing", "backing cannot back a " + described + " custom block on this exact target: a"
                + " player can never break it, or breaks it at once");

        JsonObject state = object(resource, config, "state", path + ".state");
        if (state.size() > ContentBlockProfile.MAX_STATE_PROPERTIES)
            throw invalid(resource, path + ".state", "native state has too many properties");
        // Exactly the backing's properties the placement does not set: each named, none guessed. A string or chorus block
        // instead declares only what nothing rewrites (a string's disarmed), which ContentBlockSupportShapes checks below.
        Set<String> placed = ContentBlockShapes.placedProperties(shape, orientation);
        Set<String> declared = new TreeSet<>(properties(material));
        declared.removeAll(placed);
        for (String property : state.keySet()) {
            String at = path + ".state." + property;
            String value = string(resource, state, property, at, 32);
            if (!PROPERTY.matcher(property).matches() || !PROPERTY.matcher(value).matches())
                throw invalid(resource, at, "native state property is not valid");
            if (placed.contains(property))
                throw invalid(resource, at, "native state property is set by the placement, never declared");
            if (!declared.contains(property))
                throw invalid(resource, at, "native state property is not a property of the backing on this exact target");
            if (supported) continue;
            Set<String> values = ContentBlockShapes.DECLARED_VALUES.get(property);
            if (values == null || !values.contains(value))
                throw invalid(resource, at, "a " + described + " custom block is not placed with " + property + "=" + value);
        }
        for (String property : supported ? Set.<String>of() : declared) {
            if (!state.has(property)) throw invalid(resource, path + ".state", "native state must declare " + property);
        }

        JsonObject faces = object(resource, config, "faces", path + ".faces");
        rejectUnknown(resource, faces, path + ".faces", Set.copyOf(FACES));
        boolean anyFace = false;
        for (String face : FACES) anyFace |= bool(resource, faces, face, path + ".faces." + face);
        if (!anyFace) throw invalid(resource, path + ".faces", "at least one face must allow placement");

        validateSupportFilters(resource, config, path);
        validateBreaking(resource, config, path);
        if (supported) ContentBlockSupportShapes.validateShape(resource, config, path, shape);
        // Mergeable only on a slab, stated there; a door is never placed from a ceiling.
        ContentBlockDoorSlabShapes.validateShape(resource, config, path, shape);
        validateInteractions(resource, config, path, shape);
        // One explicit policy per native force, qualified by the shape; fire against the exact target.
        ContentBlockPhysicsPolicy.validate(resource, config, path, shape, material);
        // States, light and binding transitions, once the declared state, bindings and physics are known valid.
        ContentBlockStates.validate(resource, config, path, shape);
    }

    /** At most 8 filters over the block placed against, each one native block or block tag, once; blocks checked on the exact
     * target (tags resolve when the plan is prepared). Shared with the furniture profile. */
    static void validateSupportFilters(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        JsonArray filters = array(resource, config, "supportFilters", path + ".supportFilters");
        if (filters.size() > ContentBlockProfile.MAX_SUPPORT_FILTERS)
            throw invalid(resource, path + ".supportFilters", "support filter limit exceeded");
        Set<String> seen = new HashSet<>();
        for (int index = 0; index < filters.size(); index++) {
            String at = path + ".supportFilters[" + index + "]";
            JsonObject filter = object(resource, filters.get(index), at);
            rejectUnknown(resource, filter, at, Set.of("effect", "block", "tag"));
            oneOf(resource, string(resource, filter, "effect", at + ".effect", 8), at + ".effect", Set.of("allow", "deny"));
            if (filter.has("block") == filter.has("tag"))
                throw invalid(resource, at, "a support filter names exactly one block or one block tag");
            String kind = filter.has("block") ? "block" : "tag";
            String target = namespaced(resource, at + "." + kind, string(resource, filter, kind, at + "." + kind, 128));
            if (!target.startsWith("minecraft:")) throw invalid(resource, at + "." + kind, "support " + kind + " is not native");
            if (filter.has("block")) {
                Material block = Material.matchMaterial(target);
                if (block == null || block.isLegacy() || !block.isBlock() || block.isAir())
                    throw invalid(resource, at + ".block", "support block is not a block on this exact target");
            }
            // One filter per block or tag: a block both allowed and denied has no single reading.
            if (!seen.add(kind + ":" + target)) throw invalid(resource, at + "." + kind, "duplicate support filter");
        }
    }

    /** At most 32 bindings, each id once; {@code nativeUse: allow} only where the shape's backing has a hand use. */
    private static void validateInteractions(RuntimeResourceView resource, JsonObject config, String path, ContentBlockProfile.Shape shape)
        throws InvalidRuntimeResourceException {
        JsonArray interactions = array(resource, config, "interactions", path + ".interactions");
        if (interactions.size() > ContentBlockProfile.MAX_INTERACTIONS)
            throw invalid(resource, path + ".interactions", "interaction binding limit exceeded");
        Set<String> ids = new HashSet<>();
        for (int index = 0; index < interactions.size(); index++) {
            String at = path + ".interactions[" + index + "]";
            JsonObject binding = object(resource, interactions.get(index), at);
            rejectUnknown(resource, binding, at, INTERACTION_FIELDS);
            String id = string(resource, binding, "id", at + ".id", 64);
            if (!com.apeyron.theatron.api.content.CustomBlockEventsContract.BINDING_ID.matcher(id).matches())
                throw invalid(resource, at + ".id", "interaction binding id is not valid");
            if (!ids.add(id)) throw invalid(resource, at + ".id", "duplicate interaction binding id");
            oneOf(resource, string(resource, binding, "click", at + ".click", 8), at + ".click", CLICKS);
            oneOf(resource, string(resource, binding, "sneaking", at + ".sneaking", 16), at + ".sneaking", SNEAKING);
        }
        String nativeUse = string(resource, config, "nativeUse", path + ".nativeUse", 8);
        oneOf(resource, nativeUse, path + ".nativeUse", NATIVE_USES);
        if (nativeUse.equals("allow") && !ContentBlockShapes.hasNativeUse(shape))
            throw invalid(resource, path + ".nativeUse", "a " + shape.wireName() + " block's backing has no native use to allow");
    }

    /** Break rules (at most 16) and the fallback: one tool each, bounded hardness, damage and drops; equal tools are ambiguous. */
    private static void validateBreaking(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        JsonArray rules = array(resource, config, "breakRules", path + ".breakRules");
        if (rules.size() > ContentBlockProfile.MAX_BREAK_RULES) throw invalid(resource, path + ".breakRules", "break rule limit exceeded");
        Set<String> tools = new HashSet<>();
        int entries = 0;
        for (int index = 0; index < rules.size(); index++) {
            String at = path + ".breakRules[" + index + "]";
            JsonObject rule = object(resource, rules.get(index), at);
            rejectUnknown(resource, rule, at, RULE_FIELDS);
            JsonObject tool = object(resource, rule, "tool", at + ".tool");
            rejectUnknown(resource, tool, at + ".tool", TOOL_KINDS);
            if (tool.size() != 1) throw invalid(resource, at + ".tool", "a break rule names exactly one tool class, material or tag");
            String kind = tool.keySet().iterator().next();
            String toolPath = at + ".tool." + kind;
            String key = namespaced(resource, toolPath, string(resource, tool, kind, toolPath, 128));
            switch (kind) {
                case "class" -> {
                    if (!ContentBlockProfile.qualifiedKey(key) || key.startsWith("minecraft:"))
                        throw invalid(resource, toolPath, "tool class must be a qualified key outside the minecraft namespace");
                }
                case "material" -> {
                    if (!nativeItem(key)) throw invalid(resource, toolPath, "tool material is not an item on this exact target");
                }
                default -> {
                    if (!key.startsWith("minecraft:")) throw invalid(resource, toolPath, "tool tag is not native");
                }
            }
            if (!tools.add(kind + ":" + key)) throw invalid(resource, toolPath, "ambiguous: another rule of the same kind names this tool");
            entries += validateOutcome(resource, rule, at);
        }
        if (config.has("breakFallback")) {
            JsonObject fallback = object(resource, config, "breakFallback", path + ".breakFallback");
            rejectUnknown(resource, fallback, path + ".breakFallback", OUTCOME_FIELDS);
            entries += validateOutcome(resource, fallback, path + ".breakFallback");
        }
        if (entries > ContentBlockProfile.MAX_DROP_ENTRIES) throw invalid(resource, path + ".breakRules", "drop entry limit exceeded");
    }

    /** One rule's or the fallback's hardness, tool damage, Silk Touch flag and drops; returns its number of drop entries. */
    private static int validateOutcome(RuntimeResourceView resource, JsonObject source, String path)
        throws InvalidRuntimeResourceException {
        decimal(resource, source, "hardness", path + ".hardness", 0, ContentBlockProfile.MAX_HARDNESS);
        integer(resource, source, "toolDamage", path + ".toolDamage", 0, ContentBlockProfile.MAX_TOOL_DAMAGE);
        bool(resource, source, "silkTouch", path + ".silkTouch");
        JsonArray drops = array(resource, source, "drops", path + ".drops");
        int units = 0;
        for (int index = 0; index < drops.size(); index++) {
            String at = path + ".drops[" + index + "]";
            JsonObject drop = object(resource, drops.get(index), at);
            rejectUnknown(resource, drop, at, DROP_FIELDS);
            if (drop.has("item") == drop.has("material")) throw invalid(resource, at, "a drop names exactly one Custom Item or one native material");
            if (drop.has("item")) {
                String item = namespaced(resource, at + ".item", string(resource, drop, "item", at + ".item", 128));
                if (!ContentBlockProfile.qualifiedKey(item) || item.startsWith("minecraft:"))
                    throw invalid(resource, at + ".item", "a dropped Item is a Custom Item key; a native item is a material");
            } else if (!nativeItem(string(resource, drop, "material", at + ".material", 128))) {
                throw invalid(resource, at + ".material", "dropped material is not an item on this exact target");
            }
            int min = integer(resource, drop, "amountMin", at + ".amountMin", 1, ContentBlockProfile.MAX_DROP_AMOUNT);
            int max = integer(resource, drop, "amountMax", at + ".amountMax", 1, ContentBlockProfile.MAX_DROP_AMOUNT);
            if (max < min) throw invalid(resource, at + ".amountMax", "a drop's maximum amount cannot be less than its minimum");
            decimal(resource, drop, "chance", at + ".chance", 0, 1);
            oneOf(resource, string(resource, drop, "silkTouch", at + ".silkTouch", 16), at + ".silkTouch", SILK_TOUCH_REQUIREMENTS);
            bool(resource, drop, "fortune", at + ".fortune");
            // The worst case before Fortune: the runtime clamp (never this contract) bounds a Fortune-scaled total.
            units += max;
        }
        if (units > ContentBlockProfile.MAX_DROP_UNITS)
            throw invalid(resource, path + ".drops", "one break drops at most " + ContentBlockProfile.MAX_DROP_UNITS + " units before Fortune");
        return drops.size();
    }

    /** What one Item's profile cannot know alone: every dropped Item is a Custom Item of this plan, and every tool tag holds
     * items on this target, none shared with another tag rule (two would match one tool equally). Runs after {@link #validate}. */
    static void validateReferences(RuntimeResourceView resource, JsonArray capabilities, Set<String> itemKeys, RecipeTagResolver tags)
        throws InvalidRuntimeResourceException {
        for (int index = 0; index < capabilities.size(); index++) {
            JsonObject capability = capabilities.get(index).getAsJsonObject();
            if (!ContentBlockProfile.ID.equals(capability.get("id").getAsString())) continue;
            String path = "body.capabilities[" + index + "].config";
            JsonObject config = capability.getAsJsonObject("config");
            JsonArray rules = config.getAsJsonArray("breakRules");
            java.util.Map<String, Set<String>> tagged = new java.util.LinkedHashMap<>();
            for (int rule = 0; rule < rules.size(); rule++) {
                String at = path + ".breakRules[" + rule + "]";
                JsonObject entry = rules.get(rule).getAsJsonObject();
                requirePlanItems(resource, entry, at, itemKeys);
                JsonObject tool = entry.getAsJsonObject("tool");
                if (!tool.has("tag")) continue;
                String tag = tool.get("tag").getAsString();
                Set<String> members = ContentBlockProfile.toolTagMembers(tag, tags);
                if (members.isEmpty()) throw invalid(resource, at + ".tool.tag", "tool tag is empty on this exact target: " + tag);
                for (var other : tagged.entrySet()) {
                    if (!java.util.Collections.disjoint(members, other.getValue()))
                        throw invalid(resource, at + ".tool.tag", "ambiguous: tool tag " + tag + " shares items with " + other.getKey()
                            + " on this exact target");
                }
                tagged.put(tag, members);
            }
            if (config.has("breakFallback")) requirePlanItems(resource, config.getAsJsonObject("breakFallback"), path + ".breakFallback", itemKeys);
        }
    }

    private static void requirePlanItems(RuntimeResourceView resource, JsonObject outcome, String path, Set<String> itemKeys)
        throws InvalidRuntimeResourceException {
        JsonArray drops = outcome.getAsJsonArray("drops");
        for (int index = 0; index < drops.size(); index++) {
            JsonObject drop = drops.get(index).getAsJsonObject();
            if (drop.has("item") && !itemKeys.contains(drop.get("item").getAsString()))
                throw invalid(resource, path + ".drops[" + index + "].item", "dropped Item is not in this plan");
        }
    }

    private static boolean nativeItem(String key) {
        Material material = Material.matchMaterial(key);
        return key.startsWith("minecraft:") && material != null && !material.isLegacy() && material.isItem() && !material.isAir();
    }

    /** A block Item is world content of its own kind: it cannot also be furniture or a backpack. */
    static void rejectCoexistence(RuntimeResourceView resource, JsonArray capabilities) throws InvalidRuntimeResourceException {
        Set<String> ids = new HashSet<>();
        for (JsonElement raw : capabilities) ids.add(raw.getAsJsonObject().get("id").getAsString());
        if (ids.contains(ContentBlockProfile.ID) && ids.stream().anyMatch(EXCLUSIVE::contains))
            throw invalid(resource, "body.capabilities",
                "block profile cannot be combined with furniture or backpack capabilities");
    }

    /** The backing's native state properties, read from its default block data ({@code minecraft:oak_log[axis=y]}). */
    static Set<String> properties(Material material) {
        String data = material.createBlockData().getAsString();
        int open = data.indexOf('[');
        if (open < 0 || !data.endsWith("]")) return Set.of();
        Set<String> names = new TreeSet<>();
        for (String entry : data.substring(open + 1, data.length() - 1).split(",")) {
            int equals = entry.indexOf('=');
            if (equals > 0) names.add(entry.substring(0, equals));
        }
        return Set.copyOf(names);
    }
}
