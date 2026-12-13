package com.apeyron.theatron.packcompiler;

import com.google.gson.*;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Comparator;
import java.util.Set;

/** Mirrors shared-types/item-presentation.ts; exported paths never enter the emitted pack. */
final class ItemModel {
    static final int MAX_BYTES = 512 * 1024;
    static final int MAX_ELEMENTS = 768;
    private static final Set<String> DIRECTIONS = Set.of("north", "south", "east", "west", "up", "down");
    /** Mirrors SUPPORTED_ITEM_MODEL_PARENTS: flat, held, and the carriers whose generated state models need their transform. */
    static final Set<String> PARENTS = Set.of("minecraft:item/generated", "minecraft:item/handheld",
        "minecraft:item/handheld_rod", "minecraft:item/bow", "minecraft:item/crossbow", "minecraft:item/fishing_rod", "minecraft:item/shield");
    private static final Set<String> DISPLAY_CONTEXTS = Set.of(
        "thirdperson_righthand", "thirdperson_lefthand", "firstperson_righthand", "firstperson_lefthand",
        "gui", "head", "ground", "fixed");
    private ItemModel() {}

    static JsonObject parse(byte[] bytes, String presentationKey) {
        return parse(bytes, presentationKey, null);
    }

    static JsonObject parse(byte[] bytes, String presentationKey, List<String> generatedTextures) {
        try {
            require(bytes.length > 0 && bytes.length <= MAX_BYTES);
            String text = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes)).toString();
            JsonObject source = new GsonBuilder().setStrictness(Strictness.STRICT).create().fromJson(text, JsonObject.class);
            keys(source, Set.of("parent", "textures", "elements", "display", "gui_light", "ambientocclusion", "format_version", "credit", "texture_size", "groups", "mcmodels", "overrides"));
            if (source.has("parent")) choice(source.get("parent"), PARENTS);
            JsonObject textures = source.getAsJsonObject("textures");
            require(textures.size() > 0 && textures.size() <= 32);
            textures.entrySet().forEach(entry -> {
                require(entry.getKey().matches("[a-zA-Z0-9_]+"));
                string(entry.getValue());
            });
            boolean geometric = source.has("elements");
            require(geometric || source.has("parent"));
            List<String> outputTextures = generatedTextures == null ? List.of(presentationKey) : generatedTextures;
            List<String> activeReferences = new ArrayList<>();
            int nativeLayerCount = 0;
            List<Map.Entry<String, JsonElement>> nativeLayers = List.of();
            if (geometric) {
                for (JsonElement elementValue : source.getAsJsonArray("elements")) {
                    JsonObject element = elementValue.getAsJsonObject();
                    for (JsonElement faceValue : element.getAsJsonObject("faces").asMap().values()) {
                        addReference(activeReferences, resolveTerminal(faceValue.getAsJsonObject().get("texture").getAsString(), textures));
                    }
                }
            } else {
                nativeLayers = textures.entrySet().stream()
                    .filter(entry -> entry.getKey().matches("layer\\d+"))
                    .sorted(Comparator.comparingInt(entry -> Integer.parseInt(entry.getKey().substring("layer".length()))))
                    .toList();
                require(!nativeLayers.isEmpty() && nativeLayers.size() <= 5);
                for (int i = 0; i < nativeLayers.size(); i++) {
                    require(nativeLayers.get(i).getKey().equals("layer" + i));
                    addReference(activeReferences, resolveTerminal(nativeLayers.get(i).getValue().getAsString(), textures));
                }
                nativeLayerCount = nativeLayers.size();
            }
            if (textures.has("particle")) addReference(activeReferences, resolveTerminal(textures.get("particle").getAsString(), textures));
            require(!activeReferences.isEmpty() && activeReferences.size() <= 32);
            require(generatedTextures == null || activeReferences.size() == outputTextures.size());
            Map<String, String> referenceToLayer = new LinkedHashMap<>();
            for (int i = 0; i < activeReferences.size(); i++) referenceToLayer.put(activeReferences.get(i), generatedTextures == null ? "layer0" : "layer" + i);
            JsonObject model = new JsonObject();
            JsonObject bound = new JsonObject();
            int boundLayerCount = geometric ? outputTextures.size() : nativeLayerCount;
            for (int i = 0; i < boundLayerCount; i++) {
                String texture = geometric
                    ? outputTextures.get(i)
                    : resolveTexture(nativeLayers.get(i).getValue().getAsString(), textures, referenceToLayer, outputTextures);
                bound.addProperty("layer" + i, texture);
            }
            model.add("textures", bound);
            if (source.has("parent")) model.add("parent", source.get("parent"));
            if (geometric) {
                require(!source.has("parent"));
                JsonArray elements = source.getAsJsonArray("elements");
                require(!elements.isEmpty() && elements.size() <= MAX_ELEMENTS);
                String particle = textures.has("particle")
                    ? resolveTexture(textures.get("particle").getAsString(), textures, referenceToLayer, outputTextures)
                    : outputTextures.get(0);
                bound.addProperty("particle", particle);
                JsonArray normalized = new JsonArray();
                for (JsonElement entry : elements) {
                    JsonObject element = entry.getAsJsonObject();
                    keys(element, Set.of("from", "to", "rotation", "shade", "faces", "name"));
                    vector(element.get("from"), 3, -16, 32);
                    vector(element.get("to"), 3, -16, 32);
                    // Preserve signed dimensions used by inverted-hull outlines.
                    if (element.has("shade")) bool(element.get("shade"));
                    if (element.has("rotation")) {
                        JsonObject rotation = element.getAsJsonObject("rotation");
                        keys(rotation, Set.of("angle", "axis", "origin", "rescale"));
                        numericChoice(rotation.get("angle"), Set.of(-45.0, -22.5, 0.0, 22.5, 45.0));
                        choice(rotation.get("axis"), Set.of("x", "y", "z"));
                        vector(rotation.get("origin"), 3, -16, 32);
                        if (rotation.has("rescale")) bool(rotation.get("rescale"));
                    }
                    JsonObject faces = element.getAsJsonObject("faces");
                    keys(faces, DIRECTIONS);
                    require(faces.size() > 0);
                    JsonObject normalizedFaces = new JsonObject();
                    for (var faceEntry : faces.entrySet()) {
                        JsonObject face = faceEntry.getValue().getAsJsonObject();
                        keys(face, Set.of("texture", "uv", "rotation", "cullface", "tintindex"));
                        string(face.get("texture"));
                        if (face.has("uv")) vector(face.get("uv"), 4, -1024, 1024);
                        if (face.has("rotation")) numericChoice(face.get("rotation"), Set.of(0.0, 90.0, 180.0, 270.0));
                        if (face.has("cullface")) choice(face.get("cullface"), DIRECTIONS);
                        if (face.has("tintindex")) {
                            double tint = number(face.get("tintindex"), -1, 255);
                            require(tint == Math.rint(tint));
                        }
                        String reference = face.get("texture").getAsString();
                        String layer = referenceToLayer.get(resolveTerminal(reference, textures));
                        require(layer != null);
                        JsonObject normalizedFace = face.deepCopy();
                        normalizedFace.addProperty("texture", "#" + layer);
                        normalizedFaces.add(faceEntry.getKey(), normalizedFace);
                    }
                    JsonObject normalizedElement = element.deepCopy();
                    normalizedElement.remove("name");
                    normalizedElement.add("faces", normalizedFaces);
                    normalized.add(normalizedElement);
                }
                model.add("elements", normalized);
            } else if (textures.has("particle")) {
                bound.addProperty("particle", resolveTexture(
                    textures.get("particle").getAsString(), textures, referenceToLayer, outputTextures));
            }
            if (source.has("display")) {
                JsonObject display = source.getAsJsonObject("display");
                JsonObject normalizedDisplay = new JsonObject();
                for (var entry : display.entrySet()) {
                    if (!DISPLAY_CONTEXTS.contains(entry.getKey())) continue;
                    JsonObject transform = entry.getValue().getAsJsonObject();
                    keys(transform, Set.of("rotation", "translation", "scale"));
                    if (transform.has("rotation")) vector(transform.get("rotation"), 3, -360, 360);
                    if (transform.has("translation")) vector(transform.get("translation"), 3, -80, 80);
                    // Vanilla clamps display scale to ±4; a negative scale mirrors the model (Blockbench off-hand poses).
                    if (transform.has("scale")) vector(transform.get("scale"), 3, -4, 4);
                    normalizedDisplay.add(entry.getKey(), transform.deepCopy());
                }
                if (!normalizedDisplay.isEmpty()) model.add("display", normalizedDisplay);
            }
            if (source.has("gui_light")) {
                choice(source.get("gui_light"), Set.of("front", "side"));
                model.add("gui_light", source.get("gui_light"));
            }
            if (source.has("ambientocclusion")) {
                bool(source.get("ambientocclusion"));
                model.add("ambientocclusion", source.get("ambientocclusion"));
            }
            return model;
        } catch (Exception invalid) {
            throw new CompilationException("asset.model-json", presentationKey,
                "Model must be supported Minecraft Java geometry or generated/handheld, within 512 KiB");
        }
    }
    private static String resolveTexture(String reference, JsonObject textures,
        Map<String, String> referenceToLayer, List<String> outputTextures) {
        String layer = referenceToLayer.get(resolveTerminal(reference, textures));
        require(layer != null);
        return outputTextures.get(Integer.parseInt(layer.substring("layer".length())));
    }
    private static String resolveTerminal(String reference, JsonObject textures) {
        if (!reference.startsWith("#")) return reference;
        String key = reference.substring(1);
        Set<String> seen = new java.util.HashSet<>();
        while (true) {
            require(seen.add(key) && textures.has(key));
            String next = textures.get(key).getAsString();
            if (!next.startsWith("#")) return next;
            if (next.equals("#" + key) && key.matches("layer\\d+")) return key;
            key = next.substring(1);
        }
    }
    private static void addReference(List<String> references, String reference) {
        if (!references.contains(reference)) references.add(reference);
    }
    private static void require(boolean valid) { if (!valid) throw new IllegalArgumentException(); }
    private static void keys(JsonObject value, Set<String> allowed) { require(allowed.containsAll(value.keySet())); }
    private static void string(JsonElement value) {
        require(value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString());
        require(!value.getAsString().isEmpty() && value.getAsString().length() <= 512);
    }
    private static void choice(JsonElement value, Set<String> choices) { string(value); require(choices.contains(value.getAsString())); }
    private static void bool(JsonElement value) { require(value.isJsonPrimitive() && value.getAsJsonPrimitive().isBoolean()); }
    private static double number(JsonElement value, double min, double max) {
        require(value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber());
        double n = value.getAsDouble();
        require(Double.isFinite(n) && n >= min && n <= max);
        return n;
    }
    private static void numericChoice(JsonElement value, Set<Double> choices) { require(choices.contains(number(value, -360, 360))); }
    private static void vector(JsonElement value, int size, double min, double max) {
        require(value != null && value.isJsonArray() && value.getAsJsonArray().size() == size);
        value.getAsJsonArray().forEach(n -> number(n, min, max));
    }
}
