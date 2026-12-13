package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeContractConstraints;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryText;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class HudDefinitionRuntimeContract {
    static final String KIND = "theatron:hud.definition";
    static final int VERSION = 1;

    private static final int MAX_BODY_BYTES = 128 * 1024;

    private HudDefinitionRuntimeContract() {}

    static List<NormalizedHudDefinition> parseAll(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws InvalidRuntimeResourceException {
        if (resources.size() > 256) throw new InvalidRuntimeResourceException("HUD definition resource limit exceeded");
        Set<String> hudKeys = new HashSet<>();
        List<NormalizedHudDefinition> result = new ArrayList<>();
        for (RuntimeResourceView resource : resources) {
            if (!KIND.equals(resource.kind()) || resource.schemaVersion() != VERSION) {
                throw invalid(resource, "schemaVersion", "expected " + KIND + " v" + VERSION);
            }
            namespaced(resource, "key", resource.key());
            if (!hudKeys.add(resource.key())) throw invalid(resource, "key", "duplicate HUD definition key");
            result.add(parse(context, resource));
        }
        return List.copyOf(result);
    }

    private static NormalizedHudDefinition parse(
        RuntimeMaterializationContext context,
        RuntimeResourceView resource
    ) throws InvalidRuntimeResourceException {
        JsonObject body = resource.body();
        if (CanonicalJson.serialize(body).getBytes(StandardCharsets.UTF_8).length > MAX_BODY_BYTES) {
            throw invalid(resource, "body", "HUD definition exceeds the supported size");
        }
        rejectUnknown(resource, body, "body", Set.of(
            "presentationInputHash", "presentationKey", "fontKey", "glyphs", "layouts"));
        String presentationInputHash = string(resource, body, "presentationInputHash", "body.presentationInputHash", 64);
        String presentationKey = namespaced(resource, "body.presentationKey",
            string(resource, body, "presentationKey", "body.presentationKey", 128));
        String fontKey = namespaced(resource, "body.fontKey",
            string(resource, body, "fontKey", "body.fontKey", 128));
        context.requirePresentation(resource.key(), presentationInputHash, presentationKey);
        context.requirePresentation(resource.key(), presentationInputHash, fontKey);

        Set<String> glyphKeys = glyphs(context, resource,
            array(resource, body.get("glyphs"), "body.glyphs"), presentationInputHash);
        layouts(resource, array(resource, body.get("layouts"), "body.layouts"), glyphKeys);
        return new NormalizedHudDefinition(resource.key(), presentationInputHash, presentationKey, fontKey, body);
    }

    private static Set<String> glyphs(
        RuntimeMaterializationContext context,
        RuntimeResourceView resource,
        JsonArray glyphs,
        String presentationInputHash
    ) throws InvalidRuntimeResourceException {
        if (glyphs.size() > 256) throw invalid(resource, "body.glyphs", "glyph limit exceeded");
        Set<String> keys = new HashSet<>();
        Set<Integer> codepoints = new HashSet<>();
        for (int index = 0; index < glyphs.size(); index++) {
            String path = "body.glyphs[" + index + "]";
            JsonObject glyph = object(resource, glyphs.get(index), path);
            rejectUnknown(resource, glyph, path, Set.of("key", "codepoint"));
            String key = namespaced(resource, path + ".key", string(resource, glyph, "key", path + ".key", 128));
            if (!keys.add(key)) throw invalid(resource, path + ".key", "duplicate glyph key");
            int codepoint = integer(resource, glyph.get("codepoint"), path + ".codepoint", 0xe000, 0xf8ff);
            if (!codepoints.add(codepoint)) throw invalid(resource, path + ".codepoint", "duplicate glyph codepoint");
            context.requirePresentation(resource.key(), presentationInputHash, key);
        }
        return Set.copyOf(keys);
    }

    private static void layouts(RuntimeResourceView resource, JsonArray layouts, Set<String> glyphKeys)
        throws InvalidRuntimeResourceException {
        if (layouts.isEmpty() || layouts.size() > 64) {
            throw invalid(resource, "body.layouts", "layout count is outside the supported range");
        }
        Set<String> keys = new HashSet<>();
        for (int index = 0; index < layouts.size(); index++) {
            String path = "body.layouts[" + index + "]";
            JsonObject layout = object(resource, layouts.get(index), path);
            rejectUnknown(resource, layout, path, Set.of("key", "display", "template", "glyphKeys", "segments"));
            String key = namespaced(resource, path + ".key", string(resource, layout, "key", path + ".key", 128));
            if (!keys.add(key)) throw invalid(resource, path + ".key", "duplicate layout key");
            String display = string(resource, layout, "display", path + ".display", 16);
            if (!Set.of("actionbar", "bossbar").contains(display)) {
                throw invalid(resource, path + ".display", "display is not supported: " + display);
            }
            String template = string(resource, layout, "template", path + ".template", 4_096);
            // A layout that prints a Story value carries its compiled segments (ADR-0137, `hud:story-text`).
            try {
                if (layout.has("segments")) StoryText.fromJson(layout.get("segments"), HudPlan.Layout.CONTEXT);
                else StoryText.parse(template, HudPlan.Layout.CONTEXT);
            } catch (IllegalArgumentException error) {
                throw invalid(resource, path + (layout.has("segments") ? ".segments" : ".template"), error.getMessage());
            }
            JsonArray references = array(resource, layout.get("glyphKeys"), path + ".glyphKeys");
            if (references.size() > 64) throw invalid(resource, path + ".glyphKeys", "glyph reference limit exceeded");
            Set<String> referenced = new HashSet<>();
            for (int glyph = 0; glyph < references.size(); glyph++) {
                JsonElement value = references.get(glyph);
                if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
                    throw invalid(resource, path + ".glyphKeys[" + glyph + "]", "glyph key must be a string");
                }
                String glyphKey = namespaced(resource, path + ".glyphKeys[" + glyph + "]", value.getAsString());
                if (!glyphKeys.contains(glyphKey)) throw invalid(resource, path + ".glyphKeys[" + glyph + "]", "glyph reference does not exist");
                if (!referenced.add(glyphKey)) throw invalid(resource, path + ".glyphKeys[" + glyph + "]", "duplicate glyph reference");
            }
        }
    }

    private static void rejectUnknown(RuntimeResourceView resource, JsonObject object, String path, Set<String> allowed)
        throws InvalidRuntimeResourceException {
        for (String field : object.keySet()) {
            if (!allowed.contains(field)) throw invalid(resource, path + "." + field, "field is not supported");
        }
    }

    private static JsonObject object(RuntimeResourceView resource, JsonElement value, String path)
        throws InvalidRuntimeResourceException {
        if (value == null || !value.isJsonObject()) throw invalid(resource, path, "object is required");
        return value.getAsJsonObject();
    }

    private static JsonArray array(RuntimeResourceView resource, JsonElement value, String path)
        throws InvalidRuntimeResourceException {
        if (value == null || !value.isJsonArray()) throw invalid(resource, path, "array is required");
        return value.getAsJsonArray();
    }

    private static String string(RuntimeResourceView resource, JsonObject source, String field, String path, int max)
        throws InvalidRuntimeResourceException {
        JsonElement value = source.get(field);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
            || value.getAsString().isBlank() || value.getAsString().length() > max) {
            throw invalid(resource, path, "non-empty string is required");
        }
        return value.getAsString();
    }

    private static int integer(RuntimeResourceView resource, JsonElement value, String path, int min, int max)
        throws InvalidRuntimeResourceException {
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            throw invalid(resource, path, "integer is required");
        }
        double number = value.getAsDouble();
        if (!Double.isFinite(number) || number != Math.rint(number) || number < min || number > max) {
            throw invalid(resource, path, "integer is outside the supported range");
        }
        return value.getAsInt();
    }

    private static String namespaced(RuntimeResourceView resource, String path, String value)
        throws InvalidRuntimeResourceException {
        try {
            return RuntimeContractConstraints.requireNamespacedKey(value);
        } catch (IllegalArgumentException error) {
            throw invalid(resource, path, "namespaced key is not valid");
        }
    }

    private static InvalidRuntimeResourceException invalid(RuntimeResourceView resource, String path, String message) {
        return new InvalidRuntimeResourceException(resource.key() + " " + path + ": " + message);
    }
}
