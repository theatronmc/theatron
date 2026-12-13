package com.apeyron.theatron.api.story;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * Player-facing text compiled at publication into ordered segments (ADR-0137): literals, Story
 * Variables, External Values and the surface's own context values. Rendering reads the in-memory
 * Story snapshot and never scans text; the only tokenizer here runs once at activation, for text
 * that was published without a compiled template.
 */
public record StoryText(List<Segment> segments) {
    public static final int MAX_SEGMENTS = 65;
    public static final int MAX_TEXT = 4096;

    public sealed interface Segment permits Literal, VariableRef, ExternalRef, ContextRef {}
    public record Literal(String text) implements Segment {
        public Literal { Objects.requireNonNull(text, "text"); }
    }
    public record VariableRef(String key) implements Segment {
        public VariableRef { Objects.requireNonNull(key, "key"); }
    }
    public record ExternalRef(String key) implements Segment {
        public ExternalRef { Objects.requireNonNull(key, "key"); }
    }
    public record ContextRef(String name) implements Segment {
        public ContextRef { Objects.requireNonNull(name, "name"); }
    }

    /** Reads one External Value for a viewer; the caller decides when a PAPI read is allowed. */
    @FunctionalInterface
    public interface ExternalText {
        String text(UUID viewer, String key);
    }

    public StoryText {
        segments = List.copyOf(segments);
        if (segments.size() > MAX_SEGMENTS) throw new IllegalArgumentException("Story text has too many segments");
    }

    public static StoryText literal(String text) {
        return new StoryText(text.isEmpty() ? List.of() : List.of(new Literal(text)));
    }

    /** The publication wire form: `[{kind: "literal", text} | {kind: "variable"|"external", key} | {kind: "context", name}]`. */
    public static StoryText fromJson(JsonElement raw, Set<String> contextNames) {
        if (raw == null || !raw.isJsonArray()) throw new IllegalArgumentException("Story text segments must be an array");
        JsonArray array = raw.getAsJsonArray();
        if (array.size() > MAX_SEGMENTS) throw new IllegalArgumentException("Story text has too many segments");
        List<Segment> segments = new ArrayList<>(array.size());
        int length = 0;
        for (JsonElement element : array) {
            if (!element.isJsonObject()) throw new IllegalArgumentException("Story text segment must be an object");
            JsonObject segment = element.getAsJsonObject();
            String kind = string(segment, "kind");
            Segment parsed = switch (kind) {
                case "literal" -> new Literal(string(segment, "text"));
                case "variable" -> new VariableRef(key(segment));
                case "external" -> new ExternalRef(key(segment));
                case "context" -> {
                    String name = string(segment, "name");
                    if (!contextNames.contains(name)) throw new IllegalArgumentException("Story text context is not available here: " + name);
                    yield new ContextRef(name);
                }
                default -> throw new IllegalArgumentException("Unsupported Story text segment: " + kind);
            };
            if (segment.size() != 2) throw new IllegalArgumentException("Story text segment has unknown fields");
            if (parsed instanceof Literal literal) length += literal.text().length();
            if (length > MAX_TEXT) throw new IllegalArgumentException("Story text exceeds its length");
            segments.add(parsed);
        }
        return new StoryText(segments);
    }

    /**
     * Activation-time tokenizer for authored text published without a template: the named context
     * tokens become context segments and everything else stays literal, exactly as it read before.
     */
    public static StoryText parse(String text, Set<String> contextNames) {
        List<Segment> segments = new ArrayList<>();
        StringBuilder literal = new StringBuilder();
        int index = 0;
        while (index < text.length()) {
            int open = text.indexOf('{', index);
            int close = open < 0 ? -1 : text.indexOf('}', open);
            if (open < 0 || close < 0) { literal.append(text, index, text.length()); break; }
            String name = text.substring(open + 1, close);
            literal.append(text, index, open);
            if (contextNames.contains(name)) {
                if (!literal.isEmpty()) { segments.add(new Literal(literal.toString())); literal.setLength(0); }
                segments.add(new ContextRef(name));
            } else literal.append(text, open, close + 1);
            index = close + 1;
        }
        if (!literal.isEmpty()) segments.add(new Literal(literal.toString()));
        return new StoryText(segments);
    }

    public Set<String> variableKeys() {
        Set<String> keys = new LinkedHashSet<>();
        for (Segment segment : segments) if (segment instanceof VariableRef variable) keys.add(variable.key());
        return Set.copyOf(keys);
    }

    public Set<String> externalKeys() {
        Set<String> keys = new LinkedHashSet<>();
        for (Segment segment : segments) if (segment instanceof ExternalRef external) keys.add(external.key());
        return Set.copyOf(keys);
    }

    public boolean readsStory() {
        return segments.stream().anyMatch(segment -> segment instanceof VariableRef || segment instanceof ExternalRef);
    }

    public boolean hasContext(String name) {
        return segments.stream().anyMatch(segment -> segment instanceof ContextRef context && context.name().equals(name));
    }

    /** Renders for one viewer; External Values are read directly and fall back to their `0` default (ADR-0083). */
    public String render(StoryValues story, UUID viewer, Function<String, String> context) {
        return render(story, viewer, (player, key) -> externalText(story, player, key), context);
    }

    /**
     * Renders for one viewer: a player Variable is the viewer's value and a server Variable the
     * shared one; a missing value or context renders empty, never literal braces.
     */
    public String render(StoryValues story, UUID viewer, ExternalText externals, Function<String, String> context) {
        StringBuilder out = new StringBuilder();
        for (Segment segment : segments) {
            switch (segment) {
                case Literal literal -> out.append(literal.text());
                case VariableRef variable -> story.valueFor(viewer, variable.key())
                    .ifPresent(snapshot -> out.append(format(snapshot.value())));
                case ExternalRef external -> out.append(Objects.requireNonNullElse(externals.text(viewer, external.key()), ""));
                case ContextRef named -> out.append(Objects.requireNonNullElse(context.apply(named.name()), ""));
            }
        }
        return out.toString();
    }

    /** One formatting contract for every surface, equal to `theatron:text.*` (ADR-0137 §4). */
    public static String format(StoryValues.Value value) {
        return switch (value) {
            case StoryValues.IntegerValue integer -> Long.toString(integer.value());
            case StoryValues.DecimalValue decimal -> decimal.value();
            case StoryValues.EnumValue enumeration -> enumeration.value();
            // Publication refuses printed booleans; an unexpected one never leaks English.
            case StoryValues.BooleanValue ignored -> "";
        };
    }

    /** The External Value's text, or its `0` default when it cannot be resolved (ADR-0083). */
    public static String externalText(StoryValues story, UUID viewer, String key) {
        try {
            return format(story.externalValue(viewer, key));
        } catch (RuntimeException unavailable) {
            return "0";
        }
    }

    private static String string(JsonObject object, String field) {
        JsonElement value = object.get(field);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new IllegalArgumentException("Story text segment requires " + field);
        }
        return value.getAsString();
    }

    private static String key(JsonObject segment) {
        String key = string(segment, "key");
        if (!key.matches("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}")) throw new IllegalArgumentException("Invalid Story text key: " + key);
        return key;
    }
}
