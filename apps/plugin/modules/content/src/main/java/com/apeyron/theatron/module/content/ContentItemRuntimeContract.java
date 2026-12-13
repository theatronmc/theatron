package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

final class ContentItemRuntimeContract {
    static final String KIND = "theatron:content.item";
    static final int VERSION = 1;

    private static final int MAX_BODY_BYTES = 256 * 1024;
    private static final Set<String> TOP_LEVEL_FIELDS = Set.of(
        "presentationInputHash", "carrier", "presentation", "dataComponents", "capabilities",
        "recipes", "mechanics", "persistentData", "interactions", "definitionSha256");
    /** Capabilities no runtime accepts any more, each refused with its own message rather than as unknown:
     * {@code theatron:placeable}'s display entities gave way to {@code theatron:block}. */
    static final java.util.Map<String, String> RETIRED_CAPABILITIES = java.util.Map.of(
        "theatron:placeable", "display placeables are no longer published; a custom block is theatron:block");
    /** Versions of a live capability no runtime accepts any more, refused at the version the same way (the shared TS
     * {@code RETIRED_CAPABILITY_VERSIONS} mirrors it): version 1 furniture was empty display furniture. */
    static final java.util.Map<String, java.util.Map<Integer, String>> RETIRED_VERSIONS = java.util.Map.of(
        ContentFurnitureProfile.ID, java.util.Map.of(ContentFurnitureProfile.RETIRED_VERSION,
            "display furniture is no longer published; furniture is a profile, version 2"));
    /** The configuration version this contract accepts for a capability, which the catalog reports beside its id (the shared TS
     * {@code runtimeItemCapabilityVersion} mirrors it): furniture is its profile, version 2; every other one is version 1. */
    static int configVersion(String id) {
        return ContentFurnitureProfile.ID.equals(id) ? ContentFurnitureProfile.VERSION : 1;
    }
    private static final Set<String> CAPABILITIES = Set.of(
        "theatron:furniture", "theatron:backpack", "theatron:repair-action",
        "theatron:charges", "theatron:vanilla-policy", "theatron:soulbound", "theatron:equipped-effects",
        "theatron:smelting", "theatron:bedrock-breaking", ToolClassCapability.ID, ContentBlockProfile.ID);
    private static final Set<String> BEDROCK_BREAKING_FIELDS = Set.of(
        "materials", "breakTicks", "worlds", "regions", "floorLayers", "ceilingLayers", "dropChance", "toolDamage");
    private static final java.util.regex.Pattern WORLD_NAME = java.util.regex.Pattern.compile("[A-Za-z0-9][A-Za-z0-9_./-]{0,63}");
    private static final java.util.regex.Pattern REGION_KEY = java.util.regex.Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}");
    private static final Set<String> EQUIPPED_EFFECT_SLOTS = Set.of("main-hand", "off-hand", "head", "chest", "legs", "feet");
    private static final Set<String> ARMOR_SLOTS = Set.of("head", "chest", "legs", "feet");
    private static final List<String> VANILLA_POLICY_FLAGS = List.of(
        "allowInVanillaRecipes", "preventRenaming", "disableVanillaInteractions", "breaksFromCactus",
        "canStripLogs", "compostable", "piglinsIgnoreWhenEquipped");
    /** Wire names of {@link ContentPlan.VanillaTransformation}, derived so the contract and the enum cannot drift. */
    private static final Set<String> VANILLA_TRANSFORMATIONS = java.util.Arrays.stream(
            ContentPlan.VanillaTransformation.values())
        .map(value -> value.name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'))
        .collect(java.util.stream.Collectors.toUnmodifiableSet());
    private ContentItemRuntimeContract() {}

    static List<NormalizedContentItem> parseAll(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        if (resources.size() > 4_096) throw new InvalidRuntimeResourceException("content item resource limit exceeded");
        Set<String> itemKeys = new HashSet<>();
        for (RuntimeResourceView resource : resources) {
            requireKind(resource);
            namespaced(resource, "key", resource.key());
            if (!itemKeys.add(resource.key())) throw invalid(resource, "key", "duplicate content item key");
        }
        List<NormalizedContentItem> result = new ArrayList<>();
        int interactionCount = 0;
        for (RuntimeResourceView resource : resources) {
            var item = parse(context, resource, itemKeys, tagResolver);
            interactionCount += item.interactions().size();
            if (interactionCount > 128) throw new InvalidRuntimeResourceException("active item interaction limit exceeded");
            result.add(item);
        }
        rejectRemainderCycles(result);
        return List.copyOf(result);
    }

    private static void rejectRemainderCycles(List<NormalizedContentItem> items)
        throws InvalidRuntimeResourceException {
        var graph = new java.util.HashMap<String, String>();
        for (NormalizedContentItem item : items) {
            JsonObject components = item.body().getAsJsonObject("dataComponents");
            if (components.has("minecraft:use_remainder")) {
                graph.put(item.key(), components.getAsJsonObject("minecraft:use_remainder")
                    .get("value").getAsString());
            }
        }
        for (String start : graph.keySet()) {
            Set<String> seen = new HashSet<>();
            String current = start;
            while (current != null && graph.containsKey(current)) {
                if (!seen.add(current)) {
                    RuntimeResourceView source = items.stream().filter(item -> item.key().equals(start))
                        .findFirst().map(item -> new RuntimeResourceView(item.key(), KIND, VERSION, item.body(),
                            List.of(), List.of())).orElseThrow();
                    throw invalid(source, "body.dataComponents.minecraft:use_remainder.value",
                        "remainder dependencies contain a cycle");
                }
                current = graph.get(current);
            }
        }
    }

    private static NormalizedContentItem parse(
        RuntimeMaterializationContext context,
        RuntimeResourceView resource,
        Set<String> itemKeys,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        JsonObject body = resource.body();
        if (CanonicalJson.serialize(body).getBytes(StandardCharsets.UTF_8).length > MAX_BODY_BYTES) {
            throw invalid(resource, "body", "content item exceeds the supported size");
        }
        rejectUnknown(resource, body, "body", TOP_LEVEL_FIELDS);
        boundedJson(resource, body, "body");
        if (body.has("definitionSha256") && !string(resource, body, "definitionSha256", "body.definitionSha256", 64)
            .matches("[a-f0-9]{64}")) throw invalid(resource, "body.definitionSha256", "invalid definition hash");

        String presentationInputHash = string(resource, body, "presentationInputHash", "body.presentationInputHash", 64);
        JsonObject carrier = object(resource, body, "carrier", "body.carrier");
        rejectUnknown(resource, carrier, "body.carrier", Set.of("material"));
        String material = namespaced(resource, "body.carrier.material",
            string(resource, carrier, "material", "body.carrier.material", 128));
        Material carrierMaterial = Material.matchMaterial(material);
        if (!material.startsWith("minecraft:") || carrierMaterial == null
            || carrierMaterial.isAir() || carrierMaterial.isLegacy() || !carrierMaterial.isItem()) {
            throw invalid(resource, "body.carrier.material", "carrier material is not an item on this exact target");
        }

        JsonObject presentation = object(resource, body, "presentation", "body.presentation");
        rejectUnknown(resource, presentation, "body.presentation", Set.of("key", "name", "lore"));
        String presentationKey = presentationKey(resource, "body.presentation.key",
            string(resource, presentation, "key", "body.presentation.key", 134));
        string(resource, presentation, "name", "body.presentation.name", 512);
        if (presentation.has("lore")) strings(resource, presentation.get("lore"), "body.presentation.lore", 64, 1_024);
        context.requirePresentation(resource.key(), presentationInputHash, presentationKey);

        JsonObject dataComponents = object(resource, body, "dataComponents", "body.dataComponents");
        ItemComponentContract.validate(
            context,
            presentationInputHash,
            resource,
            dataComponents,
            itemKeys);
        List<ContentPlan.InteractionBinding> bindings = interactions(resource, body);
        JsonArray capabilities = array(resource, body, "capabilities", "body.capabilities");
        capabilities(resource, capabilities, bindings);
        int resultCapacity = dataComponents.has("minecraft:max_stack_size")
            ? dataComponents.getAsJsonObject("minecraft:max_stack_size").get("value").getAsInt()
            : carrierMaterial.getMaxStackSize();
        boolean backpack = hasCapability(capabilities, "theatron:backpack");
        if (backpack && resultCapacity != 1) {
            throw invalid(resource, "body.dataComponents.minecraft:max_stack_size",
                "backpack items must have a maximum stack size of 1");
        }
        if (backpack && hasCapability(capabilities, "theatron:furniture")) {
            throw invalid(resource, "body.capabilities", "backpack cannot be combined with furniture capabilities");
        }
        ContentBlockProfileContract.rejectCoexistence(resource, capabilities);
        ContentFurnitureProfileContract.rejectStatefulCoexistence(resource, capabilities, dataComponents, hasInstanceState(body));
        ContentBlockProfileContract.validateReferences(resource, capabilities, itemKeys, tagResolver);
        ItemRecipeContract.validate(resource, array(resource, body, "recipes", "body.recipes"), itemKeys, tagResolver,
            resultCapacity);
        if (!array(resource, body, "mechanics", "body.mechanics").isEmpty())
            throw invalid(resource, "body.mechanics", "legacy mechanics require canonical Item programs and a fresh publication");
        persistentData(resource, array(resource, body, "persistentData", "body.persistentData"));
        validateStackAndDamage(resource, dataComponents, carrierMaterial, body);
        return new NormalizedContentItem(resource.key(), presentationInputHash, material, presentationKey, body,
            bindings);
    }

    private static void validateStackAndDamage(
        RuntimeResourceView resource,
        JsonObject components,
        Material carrierMaterial,
        JsonObject body
    ) throws InvalidRuntimeResourceException {
        Integer maxStackSize = integerComponent(components, "minecraft:max_stack_size");
        Integer maxDamage = integerComponent(components, "minecraft:max_damage");
        Integer damage = integerComponent(components, "minecraft:damage");
        boolean stateful = hasInstanceState(body);
        int effectiveStackSize = maxStackSize != null ? maxStackSize : carrierMaterial.getMaxStackSize();
        boolean damageable = carrierMaterial.getMaxDurability() > 0 || maxDamage != null || damage != null;
        if (components.has("minecraft:tool") && carrierMaterial.getMaxDurability() <= 0 && maxDamage == null) {
            throw invalid(resource, "body.dataComponents.minecraft:tool",
                "tool requires a damageable carrier material");
        }
        if (components.has("minecraft:repairable") && carrierMaterial.getMaxDurability() <= 0 && maxDamage == null) {
            throw invalid(resource, "body.dataComponents.minecraft:repairable",
                "repairable requires a damageable carrier material");
        }
        if (effectiveStackSize > 1 && (damageable || stateful)) {
            throw invalid(resource, "body.dataComponents.minecraft:max_stack_size",
                "damageable or stateful items cannot be stackable");
        }
        if (damage != null) {
            int effectiveMaximum = maxDamage != null
                ? maxDamage
                : carrierMaterial.getMaxDurability();
            if (effectiveMaximum <= 0) {
                throw invalid(resource, "body.dataComponents.minecraft:damage",
                    "damage requires a damageable carrier material or max damage");
            }
            if (damage > effectiveMaximum) {
                throw invalid(resource, "body.dataComponents.minecraft:damage",
                    "damage cannot exceed max damage");
            }
        }
    }

    private static Integer integerComponent(JsonObject components, String key) {
        if (!components.has(key)) return null;
        return components.getAsJsonObject(key).get("value").getAsInt();
    }

    private static boolean hasInstanceState(JsonObject body) {
        if (!body.has("persistentData") || !body.get("persistentData").isJsonArray()) return false;
        for (JsonElement raw : body.getAsJsonArray("persistentData")) {
            if (raw.isJsonObject() && raw.getAsJsonObject().has("key")
                && raw.getAsJsonObject().get("key").isJsonPrimitive()
                && "theatron:item_instance".equals(raw.getAsJsonObject().get("key").getAsString())) {
                return true;
            }
        }
        return false;
    }

    private static List<ContentPlan.InteractionBinding> interactions(RuntimeResourceView resource, JsonObject body)
        throws InvalidRuntimeResourceException {
        if (!body.has("interactions")) return List.of();
        JsonArray entries = array(resource, body, "interactions", "body.interactions");
        if (entries.size() > 32) throw invalid(resource, "body.interactions", "interaction limit exceeded");
        List<ContentPlan.InteractionBinding> result = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        for (int index = 0; index < entries.size(); index++) {
            String path = "body.interactions[" + index + "]";
            JsonObject entry = object(resource, entries.get(index), path);
            rejectUnknown(resource, entry, path, Set.of("id", "permission", "cooldownTicks", "consumeOne"));
            String id = string(resource, entry, "id", path + ".id", 64);
            if (!ids.add(id)) throw invalid(resource, path + ".id", "duplicate interaction identity");
            var permission = entry.has("permission")
                ? java.util.Optional.of(string(resource, entry, "permission", path + ".permission", 128))
                : java.util.Optional.<String>empty();
            try {
                result.add(new ContentPlan.InteractionBinding(id, permission,
                    integer(resource, entry, "cooldownTicks", path + ".cooldownTicks", 0, 72000),
                    bool(resource, entry, "consumeOne", path + ".consumeOne")));
            } catch (IllegalArgumentException error) { throw invalid(resource, path, error.getMessage()); }
        }
        return List.copyOf(result);
    }

    private static boolean hasCapability(JsonArray capabilities, String id) {
        for (JsonElement raw : capabilities) {
            if (id.equals(raw.getAsJsonObject().get("id").getAsString())) return true;
        }
        return false;
    }

    private static void requireKind(RuntimeResourceView resource) throws InvalidRuntimeResourceException {
        if (!KIND.equals(resource.kind()) || resource.schemaVersion() != VERSION) {
            throw invalid(resource, "schemaVersion", "expected " + KIND + " v" + VERSION);
        }
    }

    private static void capabilities(
        RuntimeResourceView resource, JsonArray capabilities, List<ContentPlan.InteractionBinding> bindings
    ) throws InvalidRuntimeResourceException {
        if (capabilities.size() > 16) throw invalid(resource, "body.capabilities", "capability limit exceeded");
        Set<String> ids = new HashSet<>();
        for (int index = 0; index < capabilities.size(); index++) {
            String path = "body.capabilities[" + index + "]";
            JsonObject capability = object(resource, capabilities.get(index), path);
            rejectUnknown(resource, capability, path, Set.of("id", "version", "config"));
            String id = namespaced(resource, path + ".id", string(resource, capability, "id", path + ".id", 128));
            String retired = RETIRED_CAPABILITIES.get(id);
            if (retired != null) throw invalid(resource, path + ".id", "capability is retired: " + id + " (" + retired + ")");
            if (!CAPABILITIES.contains(id)) throw invalid(resource, path + ".id", "capability is not supported: " + id);
            if (!ids.add(id)) throw invalid(resource, path + ".id", "duplicate capability");
            // Furniture alone is at version 2, its profile; its version 1 is retired, and named so rather than out of range.
            int version = integer(resource, capability, "version", path + ".version", 1, configVersion(id));
            String retiredVersion = RETIRED_VERSIONS.getOrDefault(id, java.util.Map.of()).get(version);
            if (retiredVersion != null) {
                throw invalid(resource, path + ".version", "capability version is retired: " + id + " v" + version + " ("
                    + retiredVersion + ")");
            }
            JsonObject config = object(resource, capability, "config", path + ".config");
            if (ContentFurnitureProfile.ID.equals(id)) ContentFurnitureProfileContract.validate(resource, config, path + ".config");
            if ("theatron:smelting".equals(id) && !config.isEmpty()) {
                throw invalid(resource, path + ".config", "smelting v1 config must be empty");
            }
            if ("theatron:backpack".equals(id)) {
                rejectUnknown(resource, config, path + ".config", Set.of("rows"));
                integer(resource, config, "rows", path + ".config.rows", 1, 6);
            }
            if ("theatron:repair-action".equals(id)) validateRepairAction(resource, config, path + ".config", bindings);
            if ("theatron:charges".equals(id)) {
                rejectUnknown(resource, config, path + ".config", Set.of("maximum", "exhaustion"));
                integer(resource, config, "maximum", path + ".config.maximum", 1, 1_000_000);
                if (config.has("exhaustion")) oneOf(resource, string(resource, config, "exhaustion",
                    path + ".config.exhaustion", 16), path + ".config.exhaustion", Set.of("inert", "consume"));
            }
            if ("theatron:soulbound".equals(id)) {
                rejectUnknown(resource, config, path + ".config", Set.of("loseChance"));
                decimal(resource, config, "loseChance", path + ".config.loseChance", 0, 1);
            }
            if ("theatron:equipped-effects".equals(id)) validateEquippedEffects(resource, config, path + ".config");
            if ("theatron:bedrock-breaking".equals(id)) validateBedrockBreaking(resource, config, path + ".config");
            if (ToolClassCapability.ID.equals(id)) ContentToolClassContract.validate(resource, config, path + ".config");
            if (ContentBlockProfile.ID.equals(id)) ContentBlockProfileContract.validate(resource, config, path + ".config");
            if ("theatron:vanilla-policy".equals(id)) {
                Set<String> fields = new HashSet<>(VANILLA_POLICY_FLAGS);
                fields.add("deniedTransformations");
                rejectUnknown(resource, config, path + ".config", fields);
                for (String flag : VANILLA_POLICY_FLAGS) bool(resource, config, flag, path + ".config." + flag);
                for (String transformation : strings(resource, config.get("deniedTransformations"),
                    path + ".config.deniedTransformations", VANILLA_TRANSFORMATIONS.size(), 32)) {
                    oneOf(resource, transformation, path + ".config.deniedTransformations", VANILLA_TRANSFORMATIONS);
                }
            }
        }
    }

    /** Projection publishes every default explicitly, so the plugin requires each field rather than inventing one. */
    private static void validateEquippedEffects(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, Set.of("effects", "slots", "fullSet"));
        JsonArray effects = array(resource, config, "effects", path + ".effects");
        if (effects.isEmpty() || effects.size() > ContentPlan.EquippedEffectsCapability.MAX_EFFECTS)
            throw invalid(resource, path + ".effects", "equipped effect count is outside 1..8");
        Set<String> keys = new HashSet<>();
        for (int index = 0; index < effects.size(); index++) {
            String effectPath = path + ".effects[" + index + "]";
            JsonObject effect = object(resource, effects.get(index), effectPath);
            rejectUnknown(resource, effect, effectPath, Set.of("effect", "amplifier", "ambient", "particles", "icon"));
            String key = namespaced(resource, effectPath + ".effect", string(resource, effect, "effect", effectPath + ".effect", 128));
            if (Registry.MOB_EFFECT.get(NamespacedKey.fromString(key)) == null)
                throw invalid(resource, effectPath + ".effect", "mob effect is not registered on exact target");
            // Two grants of one type from one Item would have no defined winner.
            if (!keys.add(key)) throw invalid(resource, effectPath + ".effect", "duplicate equipped effect");
            integer(resource, effect, "amplifier", effectPath + ".amplifier", 0, 255);
            for (String flag : List.of("ambient", "particles", "icon")) bool(resource, effect, flag, effectPath + "." + flag);
        }
        List<String> slots = strings(resource, config.get("slots"), path + ".slots", EQUIPPED_EFFECT_SLOTS.size(), 16);
        if (slots.isEmpty()) throw invalid(resource, path + ".slots", "at least one slot is required");
        if (new HashSet<>(slots).size() != slots.size()) throw invalid(resource, path + ".slots", "duplicate slot");
        for (String slot : slots) oneOf(resource, slot, path + ".slots", EQUIPPED_EFFECT_SLOTS);
        if (config.has("fullSet")) {
            namespaced(resource, path + ".fullSet", string(resource, config, "fullSet", path + ".fullSet", 128));
            if (!ARMOR_SLOTS.containsAll(slots))
                throw invalid(resource, path + ".slots", "a full set is worn, so its slots must be armor slots");
        }
    }

    /**
     * Projection publishes every default explicitly, so the plugin requires each field. Nothing is enabled unless
     * its material is named, and each list is a set: a repeated world or region is refused.
     */
    private static void validateBedrockBreaking(RuntimeResourceView resource, JsonObject config, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, BEDROCK_BREAKING_FIELDS);
        List<String> materials = strings(resource, config.get("materials"), path + ".materials",
            ContentPlan.BedrockBreakingCapability.MATERIALS.size(), 128);
        if (materials.isEmpty()) throw invalid(resource, path + ".materials", "at least one enabled material is required");
        for (String material : materials) oneOf(resource, material, path + ".materials", ContentPlan.BedrockBreakingCapability.MATERIALS);
        integer(resource, config, "breakTicks", path + ".breakTicks", 1, ContentPlan.BedrockBreakingCapability.MAX_BREAK_TICKS);
        List<String> worlds = strings(resource, config.get("worlds"), path + ".worlds", ContentPlan.BedrockBreakingCapability.MAX_WORLDS, 64);
        if (worlds.isEmpty()) throw invalid(resource, path + ".worlds", "at least one world is required");
        for (int index = 0; index < worlds.size(); index++)
            if (!WORLD_NAME.matcher(worlds.get(index)).matches()) throw invalid(resource, path + ".worlds[" + index + "]", "world name is not valid");
        if (new HashSet<>(worlds).size() != worlds.size()) throw invalid(resource, path + ".worlds", "duplicate world");
        List<String> regions = strings(resource, config.get("regions"), path + ".regions", ContentPlan.BedrockBreakingCapability.MAX_REGIONS, 128);
        for (int index = 0; index < regions.size(); index++)
            if (!REGION_KEY.matcher(regions.get(index)).matches()) throw invalid(resource, path + ".regions[" + index + "]", "region key is not valid");
        if (new HashSet<>(regions).size() != regions.size()) throw invalid(resource, path + ".regions", "duplicate region");
        integer(resource, config, "floorLayers", path + ".floorLayers", 0, ContentPlan.BedrockBreakingCapability.MAX_LAYERS);
        integer(resource, config, "ceilingLayers", path + ".ceilingLayers", 0, ContentPlan.BedrockBreakingCapability.MAX_LAYERS);
        decimal(resource, config, "dropChance", path + ".dropChance", 0, 1);
        integer(resource, config, "toolDamage", path + ".toolDamage", 0, ContentPlan.BedrockBreakingCapability.MAX_TOOL_DAMAGE);
    }

    private static void validateRepairAction(
        RuntimeResourceView resource, JsonObject config, String path, List<ContentPlan.InteractionBinding> bindings
    ) throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, Set.of("bindingId", "materialKey", "restoreAmount"));
        String bindingId = string(resource, config, "bindingId", path + ".bindingId", 64);
        if (bindings.stream().noneMatch(binding -> binding.id().equals(bindingId))) {
            throw invalid(resource, path + ".bindingId", "repair action must reference one of this item's own bindings");
        }
        String materialKey = namespaced(resource, path + ".materialKey",
            string(resource, config, "materialKey", path + ".materialKey", 128));
        if (Registry.ITEM.get(NamespacedKey.fromString(materialKey)) == null) {
            throw invalid(resource, path + ".materialKey", "item is not registered on exact target");
        }
        integer(resource, config, "restoreAmount", path + ".restoreAmount", 1, 1_000_000);
    }

    private static void persistentData(RuntimeResourceView resource, JsonArray entries)
        throws InvalidRuntimeResourceException {
        if (entries.size() > 32) throw invalid(resource, "body.persistentData", "persistent data limit exceeded");
        Set<String> keys = new HashSet<>();
        Set<String> types = Set.of(
            "byte", "short", "integer", "long", "float", "double", "string",
            "byte-array", "integer-array", "long-array", "uuid");
        for (int index = 0; index < entries.size(); index++) {
            String path = "body.persistentData[" + index + "]";
            JsonObject entry = object(resource, entries.get(index), path);
            rejectUnknown(resource, entry, path, Set.of("key", "type", "value"));
            String key = namespaced(resource, path + ".key", string(resource, entry, "key", path + ".key", 128));
            if (!keys.add(key)) throw invalid(resource, path + ".key", "duplicate persistent data key");
            String type = string(resource, entry, "type", path + ".type", 32);
            if (!types.contains(type)) throw invalid(resource, path + ".type", "persistent data type is not supported: " + type);
            if ("theatron:item_instance".equals(key) && !"uuid".equals(type)) {
                throw invalid(resource, path + ".type", "theatron:item_instance is plugin-reserved identity and must use type uuid");
            }
            if ("theatron:item_charges".equals(key)) {
                throw invalid(resource, path + ".key",
                    "theatron:item_charges is plugin-managed and must not be declared in persistentData; use the theatron:charges capability instead");
            }
            JsonElement value = entry.get("value");
            if (value == null || value.isJsonNull()) throw invalid(resource, path + ".value", "persistent data value is required");
            validatePersistentValue(resource, value, path + ".value", type);
        }
    }

    private static void validatePersistentValue(
        RuntimeResourceView resource,
        JsonElement value,
        String path,
        String type
    ) throws InvalidRuntimeResourceException {
        boolean valid = switch (type) {
            case "byte" -> integralInRange(value, Byte.MIN_VALUE, Byte.MAX_VALUE);
            case "short" -> integralInRange(value, Short.MIN_VALUE, Short.MAX_VALUE);
            case "integer" -> integral(value);
            case "long" -> integralNumber(value);
            case "float" -> finiteFloat(value);
            case "double" -> number(value);
            case "string" -> text(value, 4_096);
            case "uuid" -> text(value, 36) && value.getAsString().matches(
                "[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}");
            case "byte-array" -> numberArray(value, 4_096, Byte.MIN_VALUE, Byte.MAX_VALUE);
            case "integer-array" -> numberArray(value, 1_024, Integer.MIN_VALUE, Integer.MAX_VALUE);
            case "long-array" -> numberArray(value, 1_024, Long.MIN_VALUE, Long.MAX_VALUE);
            default -> false;
        };
        if (!valid) throw invalid(resource, path, "persistent data value does not match type " + type);
        boundedJson(resource, value, path);
    }

}
