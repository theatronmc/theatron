package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ModuleContext;
import com.google.gson.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import org.bukkit.Bukkit;
import org.bukkit.Keyed;
import org.bukkit.Material;
import org.bukkit.Registry;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.Tag;
import org.bukkit.entity.EntityType;

/** Reports the runtime-owned component/registry catalog used by Content Studio v2. */
final class ContentCapabilityReporter {
    static final List<String> PAPER_COMPONENTS = List.of(
        "MAX_STACK_SIZE", "MAX_DAMAGE", "DAMAGE", "UNBREAKABLE", "CUSTOM_NAME", "ITEM_NAME",
        "ITEM_MODEL", "LORE", "RARITY", "ENCHANTMENTS", "CAN_PLACE_ON", "CAN_BREAK",
        "ATTRIBUTE_MODIFIERS", "CUSTOM_MODEL_DATA", "REPAIR_COST", "ENCHANTMENT_GLINT_OVERRIDE",
        "INTANGIBLE_PROJECTILE", "FOOD", "CONSUMABLE",
        "USE_REMAINDER", "USE_COOLDOWN", "DAMAGE_RESISTANT", "TOOL", "ENCHANTABLE", "EQUIPPABLE",
        "REPAIRABLE", "GLIDER", "TOOLTIP_STYLE", "DEATH_PROTECTION", "STORED_ENCHANTMENTS",
        "DYED_COLOR", "MAP_ID", "MAP_DECORATIONS", "MAP_POST_PROCESSING",
        "CHARGED_PROJECTILES", "BUNDLE_CONTENTS", "POTION_CONTENTS", "SUSPICIOUS_STEW_EFFECTS",
        "WRITABLE_BOOK_CONTENT", "WRITTEN_BOOK_CONTENT", "TRIM", "INSTRUMENT",
        "OMINOUS_BOTTLE_AMPLIFIER", "JUKEBOX_PLAYABLE", "RECIPES", "LODESTONE_TRACKER",
        "FIREWORK_EXPLOSION", "FIREWORKS", "PROFILE", "NOTE_BLOCK_SOUND", "BANNER_PATTERNS",
        "BASE_COLOR", "POT_DECORATIONS", "CONTAINER", "BLOCK_DATA", "CONTAINER_LOOT"
    );
    /**
     * The Item capabilities a plan may carry on this build: every id the mechanic registry prepares or leaves to the
     * module-scoped runtime, without its synthetic handlers. Taken from the registry, not the descriptor's {@code provides},
     * which names module-plan capabilities: a capability no handler activates would be advertised and then refused.
     */
    static final Set<String> ITEM_CAPABILITIES = itemCapabilityIds();
    private static final Set<String> DERIVED = Set.of("ITEM_MODEL", "CUSTOM_MODEL_DATA");
    private static final Set<String> READ_ONLY = Set.of("MAP_ID", "RECIPES");
    private static final Set<String> UNSUPPORTED = Set.of("CONTAINER_LOOT");
    private static final Gson JSON = new GsonBuilder().disableHtmlEscaping().create();

    /** Required by a resource whose furniture has beds; advertised only where this server can show them (PacketEvents). */
    static final String FURNITURE_BEDS = "content:furniture-beds-v1";

    private final ModuleContext context;
    private final TagKeys tags;
    private final java.util.function.BooleanSupplier beds;

    ContentCapabilityReporter(ModuleContext context, java.util.function.BooleanSupplier beds) { this(context, TagKeys.PAPER, beds); }

    ContentCapabilityReporter(ModuleContext context, TagKeys tags, java.util.function.BooleanSupplier beds) {
        this.context = context;
        this.tags = tags;
        this.beds = beds;
    }

    /** The tag keys the target has. Item tags come from the source recipe ingredients and break rules resolve against. */
    interface TagKeys {
        TagKeys PAPER = new TagKeys() {
            @Override public Collection<String> blocks() {
                return Registry.BLOCK.getTags().stream().map(tag -> tag.tagKey().key().asString()).toList();
            }
            @Override public Collection<String> items() {
                List<String> keys = new ArrayList<>();
                for (Tag<Material> tag : Bukkit.getTags(Tag.REGISTRY_ITEMS, Material.class)) keys.add(tag.getKey().toString());
                return keys;
            }
        };

        Collection<String> blocks();
        Collection<String> items();
    }

    void report() {
        context.mainThread().execute(() -> {
            try { context.send("content.capabilities", catalog()); }
            catch (Exception error) { context.logger().warning("Could not report Content capabilities: " + error.getMessage()); }
        });
    }

    JsonObject catalog() throws Exception {
        JsonObject catalog = new JsonObject();
        catalog.addProperty("schemaVersion", 1);
        catalog.addProperty("minecraftVersion", Bukkit.getMinecraftVersion());
        catalog.addProperty("paperVersion", Bukkit.getVersion());
        catalog.addProperty("generatedAt", Instant.now().toString());
        JsonArray properties = new JsonArray();
        for (String constant : PAPER_COMPONENTS) {
            JsonObject property = new JsonObject();
            property.addProperty("key", "minecraft:" + constant.toLowerCase(Locale.ROOT));
            property.addProperty("paperConstant", constant);
            property.addProperty("label", title(constant));
            property.addProperty("group", "Paper Data Components");
            property.addProperty("valueKind", valueKind(constant));
            property.addProperty("support", support(constant));
            property.addProperty("mode", essential(constant) ? "essential" : "advanced");
            property.addProperty("sinceMinecraft", "1.21.4");
            if (UNSUPPORTED.contains(constant)) property.addProperty("reason",
                "Il loot seed è posseduto dal server; usare la drop table Theatron.");
            properties.add(property);
        }
        catalog.add("properties", properties);
        JsonObject registries = new JsonObject();
        addRegistry(registries, "minecraft:material", Registry.MATERIAL);
        addItems(registries);
        addRegistry(registries, "minecraft:block", Registry.BLOCK);
        addKeys(registries, "minecraft:block_tag", tags.blocks());
        addKeys(registries, "minecraft:item_tag", tags.items());
        addRegistry(registries, "minecraft:attribute", Registry.ATTRIBUTE);
        addRegistry(registries, "minecraft:enchantment", Registry.ENCHANTMENT);
        addRegistry(registries, "minecraft:mob_effect", Registry.MOB_EFFECT);
        addRegistry(registries, "minecraft:instrument", Registry.INSTRUMENT);
        addRegistry(registries, "minecraft:trim_material", Registry.TRIM_MATERIAL);
        addRegistry(registries, "minecraft:trim_pattern", Registry.TRIM_PATTERN);
        addRegistry(registries, "minecraft:banner_pattern", Registry.BANNER_PATTERN);
        addRegistry(registries, "minecraft:jukebox_song", Registry.JUKEBOX_SONG);
        addKeyedValues(registries, "minecraft:particle", Particle.values());
        addKeyedValues(registries, "minecraft:sound_event", Sound.values());
        addKeyedValues(registries, "minecraft:entity_type", EntityType.values());
        catalog.add("registries", registries);
        JsonObject registryConstraints = new JsonObject();
        JsonObject enchantmentConstraints = new JsonObject();
        Map<String, Integer> enchantmentLevels = new TreeMap<>();
        Registry.ENCHANTMENT.forEach(value -> enchantmentLevels.put(value.getKey().toString(), value.getMaxLevel()));
        for (Map.Entry<String, Integer> entry : enchantmentLevels.entrySet()) {
            JsonObject constraint = new JsonObject();
            constraint.addProperty("maxLevel", entry.getValue());
            enchantmentConstraints.add(entry.getKey(), constraint);
        }
        registryConstraints.add("minecraft:enchantment", enchantmentConstraints);
        JsonObject materialConstraints = new JsonObject();
        Registry.MATERIAL.stream()
            .filter(Material::isItem)
            .sorted(java.util.Comparator.comparing(material -> material.getKey().toString()))
            .forEach(material -> {
                JsonObject constraint = new JsonObject();
                constraint.addProperty("maxDurability", material.getMaxDurability());
                materialConstraints.add(material.getKey().toString(), constraint);
            });
        registryConstraints.add("minecraft:material", materialConstraints);
        catalog.add("registryConstraints", registryConstraints);
        catalog.add("capabilities", catalogCapabilities(context.modules().providedCapabilities(), beds.getAsBoolean()));
        catalog.addProperty("hash", sha256(canonicalCatalog(catalog)));
        return catalog;
    }

    /** Module-plan capabilities of every loaded module plus Content's Item capabilities, sorted so the hash is stable, with
     * {@link #FURNITURE_BEDS} when {@code beds}: the Engine's catalog has no availability flag, so a capability this
     * server cannot honour is left out, and the publish preflight refuses what requires it. */
    static Set<String> catalogCapabilityIds(Set<String> providedCapabilities, boolean beds) {
        Set<String> ids = new TreeSet<>(ITEM_CAPABILITIES);
        if (beds) ids.add(FURNITURE_BEDS);
        for (String provided : providedCapabilities) {
            String normalized = catalogCapabilityId(provided);
            if (normalized != null) ids.add(normalized);
        }
        return Collections.unmodifiableSet(ids);
    }

    private static Set<String> itemCapabilityIds() {
        Set<String> ids = new TreeSet<>(ContentMechanicRegistry.MODULE_OWNED);
        // Only the ids are read: nothing is prepared, so the platform is never called.
        for (ContentMechanicRegistry.ContentMechanicHandler handler : ContentMechanicRegistry.standardHandlers((id, plan) -> {
            throw new IllegalStateException("capability reporting prepares no handler");
        })) ids.add(handler.id());
        ids.removeAll(Set.of(ContentMechanicRegistry.RECIPES, ContentMechanicRegistry.STATIONS));
        return Collections.unmodifiableSet(ids);
    }

    private static String catalogCapabilityId(String provided) {
        if (provided == null) return null;
        String value = provided.trim();
        if (value.isEmpty()) return null;
        return value.contains(":") ? value : "theatron:" + value;
    }

    private static String abstractRuntimeCapabilityLabel(String id) {
        return switch (id) {
            case "theatron:backpack" -> "Zaino";
            case "theatron:bedrock-breaking" -> "Rottura della bedrock";
            case "theatron:block" -> "Blocco personalizzato";
            case "theatron:charges" -> "Cariche";
            case "theatron:effects" -> "Effetti";
            case "theatron:equipped-effects" -> "Effetti equipaggiati";
            case "theatron:furniture" -> "Furniture";
            case "theatron:gameplay" -> "Gameplay";
            case "theatron:inventory" -> "Inventario";
            case "theatron:mob" -> "Creature";
            case "theatron:particles" -> "Particelle";
            case "theatron:player" -> "Giocatore";
            // theatron:placeable and theatron:mechanics are retired: nothing provides them, so they have no label here.
            case "theatron:regions" -> "Regioni";
            case "theatron:repair-action" -> "Riparazione";
            case "theatron:smelting" -> "Fusione automatica";
            case "theatron:soulbound" -> "Legato all'anima";
            case "theatron:sound" -> "Suoni";
            case "theatron:teleport" -> "Teletrasporto";
            case "theatron:tool-class" -> "Classe di strumento";
            case "theatron:vanilla-policy" -> "Regole vanilla";
            case "theatron:world" -> "Mondo";
            default -> id;
        };
    }

    /** Each capability at the configuration version the runtime contract accepts for it, so the Engine sees what it may publish. */
    static JsonArray catalogCapabilities(Set<String> providedCapabilities, boolean beds) {
        JsonArray capabilities = new JsonArray();
        for (String id : catalogCapabilityIds(providedCapabilities, beds)) {
            JsonObject value = new JsonObject(); value.addProperty("id", id);
            value.addProperty("version", ContentItemRuntimeContract.configVersion(id));
            value.addProperty("label", abstractRuntimeCapabilityLabel(id)); capabilities.add(value);
        }
        return capabilities;
    }

    private static <T extends Keyed> void addRegistry(JsonObject target, String name, Registry<T> registry) {
        JsonArray values = new JsonArray();
        List<String> keys = new ArrayList<>();
        registry.forEach(value -> keys.add(value.getKey().toString()));
        keys.stream().sorted().forEach(values::add);
        target.add(name, values);
    }

    /** Items as the plugin's own checks read them (tool, drop and repair materials): no air, no legacy material. */
    private static void addItems(JsonObject target) {
        JsonArray values = new JsonArray();
        Registry.MATERIAL.stream()
            .filter(material -> material.isItem() && !material.isAir() && !material.isLegacy())
            .map(material -> material.getKey().toString())
            .sorted()
            .forEach(values::add);
        target.add("minecraft:item", values);
    }

    private static void addKeys(JsonObject target, String name, Collection<String> keys) {
        JsonArray values = new JsonArray();
        new TreeSet<>(keys).forEach(values::add);
        target.add(name, values);
    }

    private static void addKeyedValues(JsonObject target, String name, Keyed[] values) {
        JsonArray output = new JsonArray();
        Arrays.stream(values).filter(Objects::nonNull).map(ContentCapabilityReporter::keyOf)
            .filter(Objects::nonNull)
            .sorted().forEach(output::add);
        target.add(name, output);
    }

    static String keyOf(Keyed value) {
        try {
            return value.getKey().toString();
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    private static String canonicalCatalog(JsonObject catalog) {
        JsonObject copy = catalog.deepCopy(); copy.remove("generatedAt"); copy.remove("hash");
        return JSON.toJson(copy);
    }
    private static String sha256(String value) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        return java.util.HexFormat.of().formatHex(digest);
    }
    private static String support(String key) {
        if (UNSUPPORTED.contains(key)) return "unsupported-with-reason";
        if (READ_ONLY.contains(key)) return "read-only";
        if (DERIVED.contains(key)) return "derived";
        return "editable";
    }
    private static boolean essential(String key) {
        return Set.of("CUSTOM_NAME", "LORE", "MAX_STACK_SIZE", "MAX_DAMAGE", "UNBREAKABLE", "RARITY").contains(key);
    }
    private static String valueKind(String key) {
        if (Set.of("INTANGIBLE_PROJECTILE", "GLIDER").contains(key)) return "flag";
        if (Set.of("MAX_STACK_SIZE", "MAX_DAMAGE", "DAMAGE", "REPAIR_COST", "OMINOUS_BOTTLE_AMPLIFIER", "ENCHANTABLE").contains(key)) return "integer";
        if (Set.of("DYED_COLOR", "BASE_COLOR").contains(key)) return "color";
        if (Set.of("ITEM_MODEL", "TOOLTIP_STYLE", "INSTRUMENT", "NOTE_BLOCK_SOUND", "RARITY").contains(key)) return "namespaced-key";
        if (Set.of("CUSTOM_NAME", "ITEM_NAME", "LORE").contains(key)) return "rich-text";
        if (key.equals("ATTRIBUTE_MODIFIERS")) return "list";
        if (key.equals("ENCHANTMENT_GLINT_OVERRIDE")) return "boolean";
        return "object";
    }
    private static String title(String key) {
        StringJoiner result = new StringJoiner(" ");
        for (String part : key.toLowerCase(Locale.ROOT).split("_"))
            result.add(Character.toUpperCase(part.charAt(0)) + part.substring(1));
        return result.toString();
    }
}
