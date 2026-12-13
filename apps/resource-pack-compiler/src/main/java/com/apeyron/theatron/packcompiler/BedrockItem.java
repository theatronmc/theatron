package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * One Custom Item's Bedrock Item Mapping and pack files (ADR-0152 §2): a Geyser v2 definition keyed by carrier and
 * presentation key for the base look and for each mapped Presentation Variant, each with its icon and, when it is a
 * cuboid model, its attachable.
 */
final class BedrockItem {
    static final String NAMESPACE = "theatron";
    static final String UNCONVERTIBLE = "Its model could not be converted for Bedrock.";
    private static final int SLUG_LENGTH = 20;
    private static final Set<String> HANDHELD_PARENTS = Set.of("minecraft:item/handheld", "minecraft:item/handheld_rod");

    /** The Item is left out of the Bedrock Pack; the message says why, for the creator. */
    static final class Skipped extends RuntimeException {
        Skipped(String reason) {
            super(reason, null, false, false);
        }
    }

    record Converted(Map<String, byte[]> files, Map<String, String> icons, List<JsonObject> definitions, List<String> reasons) {}

    private record Look(String name, CompiledItem.Model model, JsonElement predicate, boolean anyPredicate, int priority) {}

    private BedrockItem() {}

    /**
     * The look's name, unique per presentation key and stable across builds: the key's last segment for a reader, then
     * eight hex digits of its SHA-256. Short enough that every pack path stays under 80 characters.
     */
    static String name(String presentationKey) {
        String path = presentationKey.substring(presentationKey.indexOf(':') + 1);
        String slug = path.substring(path.lastIndexOf('/') + 1).replaceAll("[^a-z0-9_]", "_");
        if (slug.length() > SLUG_LENGTH) slug = slug.substring(0, SLUG_LENGTH);
        return slug + "_" + ResourcePackCompiler.hash(presentationKey.getBytes(StandardCharsets.UTF_8), "SHA-256").substring(0, 8);
    }

    static Converted convert(CompiledItem item) {
        if (item.material() == null) throw new Skipped("It has no carrier item.");
        String name = name(item.presentationKey());
        List<Look> looks = new ArrayList<>();
        looks.add(new Look(name, item.base(), null, false, 0));
        long damagedCount = item.variants().stream().filter(variant -> variant.variant().state().equals("damaged")).count();
        boolean firework = item.variants().stream().anyMatch(variant -> variant.variant().state().equals("firework"));
        for (CompiledItem.VariantModel variant : item.variants()) {
            String state = variant.variant().state();
            if (!BedrockCoverage.MAPPED_VARIANTS.contains(state)) continue;
            String lookName = name + "_" + variant.variant().fileName();
            looks.add(switch (state) {
                case "damaged" -> new Look(lookName, variant.model(), rangeDispatch(ItemVariants.damagedThreshold(
                    variant.variant().index(), (int) damagedCount)), false, variant.variant().index() + 1);
                case "cast" -> new Look(lookName, variant.model(), condition("fishing_rod_cast"), false, 1);
                // Java shows the charged model for a rocket too when the Item has no firework model.
                case "charged" -> firework
                    ? new Look(lookName, variant.model(), chargeType("arrow"), false, 1)
                    : new Look(lookName, variant.model(), both(chargeType("arrow"), chargeType("rocket")), true, 1);
                default -> new Look(lookName, variant.model(), chargeType("rocket"), false, 1);
            });
        }
        Set<String> reasons = new LinkedHashSet<>();
        // The looks are the models a Bedrock player holds (shared-types `bedrockHeldModelBindings`).
        if (BedrockCoverage.worn(item.material(), item.dataComponents()) && looks.stream().anyMatch(look -> look.model().cuboid())) {
            reasons.add(BedrockCoverage.WORN_ICON);
        }
        for (CompiledItem.VariantModel variant : item.variants()) {
            String reason = BedrockCoverage.variantReason(variant.variant().state());
            if (reason != null) reasons.add(reason);
        }
        JsonObject components = BedrockComponents.translate(item.material(), item.dataComponents(), reasons);
        String displayName = item.name() == null ? null : plainText(item.name());
        Map<String, byte[]> files = new TreeMap<>();
        Map<String, String> icons = new TreeMap<>();
        List<JsonObject> definitions = new ArrayList<>();
        for (Look look : looks) {
            String identifier = NAMESPACE + ":" + look.name();
            String icon = "textures/" + NAMESPACE + "/" + look.name();
            files.put(icon + ".png", look.model().cuboid() ? IconRasterizer.cuboid(look.model()) : IconRasterizer.flat(look.model()));
            icons.put(NAMESPACE + "." + look.name(), icon);
            if (look.model().cuboid()) BedrockGeometry.write(identifier, look.name(), look.model(), files);
            definitions.add(definition(item, look, identifier, displayName, components));
        }
        return new Converted(files, icons, definitions, List.copyOf(reasons));
    }

    private static JsonObject definition(CompiledItem item, Look look, String identifier, String displayName, JsonObject components) {
        JsonObject definition = new JsonObject();
        definition.addProperty("type", "definition");
        definition.addProperty("model", item.presentationKey());
        definition.addProperty("bedrock_identifier", identifier);
        if (displayName != null && !displayName.isBlank()) definition.addProperty("display_name", displayName);
        // Geyser checks higher priorities first: every variant before the base, higher damage bands first.
        definition.addProperty("priority", look.priority());
        if (look.predicate() != null) definition.add("predicate", look.predicate().deepCopy());
        if (look.anyPredicate()) definition.addProperty("predicate_strategy", "or");
        JsonObject options = new JsonObject();
        options.addProperty("icon", NAMESPACE + "." + look.name());
        options.addProperty("allow_offhand", true);
        options.addProperty("display_handheld", !look.model().cuboid() && look.model().json().has("parent")
            && HANDHELD_PARENTS.contains(look.model().json().get("parent").getAsString()));
        definition.add("bedrock_options", options);
        if (!components.isEmpty()) definition.add("components", components.deepCopy());
        return definition;
    }

    /** Java's `minecraft:damage` range, normalized: the band holds from its threshold up, as on Java. */
    private static JsonObject rangeDispatch(double threshold) {
        JsonObject predicate = new JsonObject();
        predicate.addProperty("type", "range_dispatch");
        predicate.addProperty("property", "damage");
        predicate.add("threshold", BedrockGeometry.number(threshold));
        predicate.addProperty("normalize", true);
        return predicate;
    }

    private static JsonObject condition(String property) {
        JsonObject predicate = new JsonObject();
        predicate.addProperty("type", "condition");
        predicate.addProperty("property", property);
        return predicate;
    }

    private static JsonObject chargeType(String value) {
        JsonObject predicate = new JsonObject();
        predicate.addProperty("type", "match");
        predicate.addProperty("property", "charge_type");
        predicate.addProperty("value", value);
        return predicate;
    }

    private static JsonArray both(JsonObject first, JsonObject second) {
        JsonArray predicates = new JsonArray();
        predicates.add(first);
        predicates.add(second);
        return predicates;
    }

    /** The name without MiniMessage tags: Geyser reads a JSON text component, and styling never counts on Bedrock. */
    static String plainText(String miniMessage) {
        return miniMessage.replaceAll("(?<!\\\\)<[^<>]*>", "").replace("\\<", "<");
    }
}
