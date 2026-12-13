package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryText;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

final class HudPlanParser {
    private HudPlanParser() {}

    static HudPlan parse(RuntimeMaterializationContext context, List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        List<NormalizedHudDefinition> normalized = HudDefinitionRuntimeContract.parseAll(context, resources);
        Map<String, HudPlan.Definition> definitions = new TreeMap<>();
        for (NormalizedHudDefinition definition : normalized) {
            JsonObject body = definition.body();
            Map<String, Integer> glyphs = new LinkedHashMap<>();
            for (JsonElement raw : body.getAsJsonArray("glyphs")) {
                JsonObject glyph = raw.getAsJsonObject();
                glyphs.put(glyph.get("key").getAsString(), glyph.get("codepoint").getAsInt());
            }
            Map<String, HudPlan.Layout> layouts = new LinkedHashMap<>();
            for (JsonElement raw : body.getAsJsonArray("layouts")) {
                JsonObject layout = raw.getAsJsonObject();
                String key = layout.get("key").getAsString();
                List<String> glyphKeys = new ArrayList<>();
                layout.getAsJsonArray("glyphKeys").forEach(value -> glyphKeys.add(value.getAsString()));
                HudPlan.Display display = HudPlan.Display.valueOf(layout.get("display").getAsString().toUpperCase(Locale.ROOT));
                String template = layout.get("template").getAsString();
                layouts.put(key, layout.has("segments")
                    ? new HudPlan.Layout(key, display, template, glyphKeys, StoryText.fromJson(layout.get("segments"), HudPlan.Layout.CONTEXT))
                    : new HudPlan.Layout(key, display, template, glyphKeys));
            }
            definitions.put(definition.key(), new HudPlan.Definition(
                definition.key(), definition.presentationKey(), definition.fontKey(), glyphs, layouts));
        }
        return new HudPlan(context.presentationInputHash(), definitions);
    }
}
