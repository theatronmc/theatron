package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Presentation Variants (ADR-0138): the item-definition selector tree of each carrier family, on the 1.21.4 item-model
 * properties verified against the vanilla client (`minecraft:using_item`, `minecraft:use_duration`,
 * `minecraft:crossbow/pull`, `minecraft:charge_type`, `minecraft:fishing_rod/cast`, `minecraft:damage`). Thresholds
 * are never authored: `N` ordered states map to `i / N`, three pulling states to the carrier's vanilla thresholds,
 * `damaged` to `(i + 1) / (N + 1)` with the base model below the first.
 *
 * <p>Storage-open models (ADR-0142): the `furniture-storage-open` variant's tree is one `minecraft:select` on
 * `minecraft:custom_model_data` string 0 with a single case, {@link #STORAGE_OPEN_STRING}, and the base model as fallback.
 * The plugin writes that string on a placed display while its storage is viewed; nothing else carries it.
 */
final class ItemVariants {
    static final int LIMIT = 16;
    // Package-private: ItemVariantsCompilerTest pins them to shared-types' fixtures/item-presentation-variants/contract.json.
    static final String STORAGE_OPEN = "furniture-storage-open";
    static final String STORAGE_OPEN_STRING = "theatron:furniture_storage_open";
    static final Set<String> STATES = Set.of("pulling", "charged", "firework", "blocking", "cast", "damaged", STORAGE_OPEN);
    static final Set<String> ORDERED = Set.of("pulling", "damaged");
    static final Set<String> USING = Set.of("pulling", "charged", "firework", "blocking", "cast");

    private ItemVariants() {}

    record Variant(String state, Integer index, String model) {
        String fileName() { return index == null ? state : state + "_" + index; }
    }

    /** The `presentation.variants` list as the runtime body carries it; absent means none. */
    static List<Variant> parse(JsonObject presentation, String owner) {
        JsonElement value = presentation.get("variants");
        if (value == null || value.isJsonNull()) return List.of();
        if (!value.isJsonArray() || value.getAsJsonArray().size() > LIMIT) {
            throw new CompilationException("variant.limit", owner, "presentation variants must be a list of at most " + LIMIT);
        }
        List<Variant> variants = new ArrayList<>();
        Set<String> identities = new java.util.HashSet<>();
        boolean using = false, damaged = false, furniture = false;
        for (JsonElement element : value.getAsJsonArray()) {
            if (!element.isJsonObject()) throw new CompilationException("variant.invalid", owner, "presentation variant must be an object");
            JsonObject variant = element.getAsJsonObject();
            String state = variant.has("state") && variant.get("state").isJsonPrimitive() ? variant.get("state").getAsString() : null;
            if (state == null || !STATES.contains(state)) throw new CompilationException("variant.state", owner, "unknown presentation variant state");
            Integer index = null;
            if (ORDERED.contains(state)) {
                JsonElement raw = variant.get("index");
                if (raw == null || !raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isNumber()
                    || raw.getAsDouble() != Math.rint(raw.getAsDouble()) || raw.getAsInt() < 0 || raw.getAsInt() >= LIMIT) {
                    throw new CompilationException("variant.index", owner, "ordered presentation variant needs a 0-based index");
                }
                index = raw.getAsInt();
            } else if (variant.has("index")) {
                throw new CompilationException("variant.index", owner, "presentation variant state takes no index");
            }
            JsonElement model = variant.get("model");
            if (model == null || !model.isJsonPrimitive() || !model.getAsJsonPrimitive().isString()
                || !model.getAsString().matches("[a-z0-9][a-z0-9_.-]{0,63}")) {
                throw new CompilationException("variant.model", owner, "presentation variant needs a model binding id");
            }
            Variant parsed = new Variant(state, index, model.getAsString());
            if (!identities.add(parsed.fileName())) throw new CompilationException("variant.duplicate", owner, "presentation variant is duplicated");
            if (USING.contains(state)) using = true; else if (STORAGE_OPEN.equals(state)) furniture = true; else damaged = true;
            variants.add(parsed);
        }
        if ((using ? 1 : 0) + (damaged ? 1 : 0) + (furniture ? 1 : 0) > 1) {
            throw new CompilationException("variant.family", owner, "presentation variant families cannot coexist on one item");
        }
        for (String state : ORDERED) {
            List<Integer> indices = variants.stream().filter(v -> v.state().equals(state)).map(Variant::index).sorted().toList();
            for (int i = 0; i < indices.size(); i++) {
                if (indices.get(i) != i) throw new CompilationException("variant.index", owner, "presentation variant indices must be contiguous from 0");
            }
        }
        return variants;
    }

    static JsonObject model(String reference) {
        JsonObject node = new JsonObject();
        node.addProperty("type", "minecraft:model");
        node.addProperty("model", reference);
        return node;
    }

    /** The carrier family's tree; every leaf is a plain `minecraft:model` node the client resolves. */
    static JsonObject selector(String material, String base, Map<Variant, String> references, String owner) {
        // The storage-open model is a family of its own on any carrier: parse already refused it beside another family.
        String storageOpen = single(STORAGE_OPEN, references);
        if (storageOpen != null) {
            require(references.size() == 1, owner, material);
            JsonArray cases = new JsonArray();
            cases.add(selectCase(STORAGE_OPEN_STRING, model(storageOpen)));
            JsonObject select = new JsonObject();
            select.addProperty("type", "minecraft:select");
            select.add("cases", cases);
            select.add("fallback", model(base));
            select.addProperty("index", 0);
            select.addProperty("property", "minecraft:custom_model_data");
            return select;
        }
        List<String> pulling = ordered("pulling", references);
        List<String> damaged = ordered("damaged", references);
        String charged = single("charged", references), firework = single("firework", references);
        String blocking = single("blocking", references), cast = single("cast", references);
        // `damaged` is a family of its own on any damageable carrier, a bow or a shield included: the validator
        // already refuses it beside an in-use state, so a damaged Item is the damage tree whatever it is carried on.
        if (!damaged.isEmpty()) {
            require(damaged.size() == references.size(), owner, material);
            List<Double> thresholds = new ArrayList<>();
            for (int i = 0; i < damaged.size(); i++) thresholds.add(damagedThreshold(i, damaged.size()));
            JsonObject dispatch = rangeDispatch("minecraft:damage", null, damaged, thresholds, 0, model(base));
            dispatch.addProperty("normalize", true);
            return dispatch;
        }
        switch (material) {
            case "minecraft:bow" -> {
                require(!pulling.isEmpty() && charged == null && firework == null && blocking == null && cast == null, owner, material);
                return condition("minecraft:using_item", model(base),
                    rangeDispatch("minecraft:use_duration", 0.05, pulling, pullingThresholds(material, pulling.size()), 1, model(pulling.get(0))));
            }
            case "minecraft:crossbow" -> {
                require(blocking == null && cast == null, owner, material);
                JsonObject idle;
                if (charged == null && firework == null) idle = model(base);
                else {
                    JsonArray cases = new JsonArray();
                    String arrow = charged != null ? charged : base;
                    String rocket = firework != null ? firework : arrow;
                    cases.add(selectCase("arrow", model(arrow)));
                    cases.add(selectCase("rocket", model(rocket)));
                    idle = new JsonObject();
                    idle.addProperty("type", "minecraft:select");
                    idle.add("cases", cases);
                    idle.add("fallback", model(base));
                    idle.addProperty("property", "minecraft:charge_type");
                }
                JsonObject drawn = pulling.isEmpty() ? model(base)
                    : rangeDispatch("minecraft:crossbow/pull", null, pulling, pullingThresholds(material, pulling.size()), 1, model(pulling.get(0)));
                return condition("minecraft:using_item", idle, drawn);
            }
            case "minecraft:shield" -> {
                require(blocking != null && references.size() == 1, owner, material);
                return condition("minecraft:using_item", model(base), model(blocking));
            }
            case "minecraft:fishing_rod" -> {
                require(cast != null && references.size() == 1, owner, material);
                return condition("minecraft:fishing_rod/cast", model(base), model(cast));
            }
            default -> {
                // Only an in-use state reaches here, and no other carrier renders one.
                require(false, owner, material);
                throw new IllegalStateException("unreachable");
            }
        }
    }

    /** `count` damaged states split `(0, 1]` into `count + 1` bands, the base model below the first. */
    static double damagedThreshold(int index, int count) {
        return (index + 1) / (double) (count + 1);
    }

    private static List<Double> pullingThresholds(String material, int count) {
        List<Double> thresholds = new ArrayList<>();
        if (count == 3 && material.equals("minecraft:bow")) return List.of(0.0, 0.65, 0.9);
        if (count == 3 && material.equals("minecraft:crossbow")) return List.of(0.0, 0.58, 1.0);
        for (int i = 0; i < count; i++) thresholds.add(i / (double) count);
        return thresholds;
    }

    private static JsonObject condition(String property, JsonObject onFalse, JsonObject onTrue) {
        JsonObject node = new JsonObject();
        node.addProperty("type", "minecraft:condition");
        node.add("on_false", onFalse);
        node.add("on_true", onTrue);
        node.addProperty("property", property);
        return node;
    }

    /** Entries from `first` on, each at its threshold; the states before `first` are the fallback. */
    private static JsonObject rangeDispatch(String property, Double scale, List<String> models, List<Double> thresholds,
                                            int first, JsonObject fallback) {
        JsonObject node = new JsonObject();
        node.addProperty("type", "minecraft:range_dispatch");
        JsonArray entries = new JsonArray();
        for (int i = first; i < models.size(); i++) {
            JsonObject entry = new JsonObject();
            entry.add("model", model(models.get(i)));
            entry.addProperty("threshold", thresholds.get(i));
            entries.add(entry);
        }
        node.add("entries", entries);
        node.add("fallback", fallback);
        node.addProperty("property", property);
        if (scale != null) node.addProperty("scale", scale);
        return node;
    }

    private static JsonObject selectCase(String when, JsonObject model) {
        JsonObject entry = new JsonObject();
        entry.add("model", model);
        entry.addProperty("when", when);
        return entry;
    }

    private static List<String> ordered(String state, Map<Variant, String> references) {
        return references.entrySet().stream()
            .filter(entry -> entry.getKey().state().equals(state))
            .sorted(Comparator.comparingInt(entry -> entry.getKey().index()))
            .map(Map.Entry::getValue)
            .toList();
    }

    private static String single(String state, Map<Variant, String> references) {
        return references.entrySet().stream().filter(entry -> entry.getKey().state().equals(state))
            .map(Map.Entry::getValue).findFirst().orElse(null);
    }

    private static void require(boolean valid, String owner, String material) {
        if (!valid) throw new CompilationException("variant.carrier", owner, "presentation variant state is not rendered on " + material);
    }
}
