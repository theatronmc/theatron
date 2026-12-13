package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.story.StoryText;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** Immutable HUD projection prepared from signed Runtime Snapshot resources. */
record HudPlan(String presentationInputHash, Map<String, Definition> definitions) {
    HudPlan {
        if (presentationInputHash == null || presentationInputHash.length() != 64) {
            throw new IllegalArgumentException("presentation input hash is required");
        }
        definitions = Collections.unmodifiableMap(new TreeMap<>(definitions));
    }

    static HudPlan empty(String presentationInputHash) {
        return new HudPlan(presentationInputHash, Map.of());
    }

    int layoutCount() {
        return definitions.values().stream().mapToInt(value -> value.layouts().size()).sum();
    }

    record Definition(
        String key,
        String presentationKey,
        String fontKey,
        Map<String, Integer> glyphs,
        Map<String, Layout> layouts
    ) {
        Definition {
            glyphs = Collections.unmodifiableMap(new TreeMap<>(glyphs));
            layouts = Collections.unmodifiableMap(new TreeMap<>(layouts));
        }
    }

    /** A layout's template compiled once: Story values and context tokens are segments (ADR-0137). */
    record Layout(String key, Display display, String template, List<String> glyphKeys, StoryText text) {
        static final Set<String> CONTEXT = Set.of("player", "health", "max_health", "world", "time", "x", "y", "z");

        Layout {
            glyphKeys = List.copyOf(glyphKeys);
            java.util.Objects.requireNonNull(text, "text");
        }

        /** A template published without segments keeps its context tokens and reads no Story value. */
        Layout(String key, Display display, String template, List<String> glyphKeys) {
            this(key, display, template, glyphKeys, StoryText.parse(template, CONTEXT));
        }
    }

    enum Display { ACTIONBAR, BOSSBAR }
}
