package com.apeyron.theatron.api.conversation;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

/** Provider-neutral authored message text. It deliberately contains no MiniMessage syntax. */
public record ConversationText(List<Segment> segments) {
    public ConversationText {
        segments = List.copyOf(segments);
    }

    public static ConversationText plain(String text) {
        if (text.isEmpty()) return new ConversationText(List.of());
        List<Segment> segments = new ArrayList<>();
        String[] lines = text.split("\\r\\n|[\\n\\u000B\\f\\r\\u0085\\u2028\\u2029]", -1);
        for (int index = 0; index < lines.length; index++) {
            if (!lines[index].isEmpty()) segments.add(TextSegment.text(lines[index], Decorations.NONE, null));
            if (index < lines.length - 1) segments.add(LineBreakSegment.INSTANCE);
        }
        return new ConversationText(segments);
    }

    /**
     * The resolved prose as plain text, for a client that shows no formatting: line breaks kept, list
     * items on their own lines with the chat's markers ({@code 1. } or {@code • }). Placeholders must
     * be resolved first, as for every renderer.
     */
    public String toPlainText() {
        StringBuilder out = new StringBuilder();
        appendPlain(segments, out);
        return out.toString();
    }

    private static void appendPlain(List<Segment> segments, StringBuilder out) {
        for (int index = 0; index < segments.size(); index++) {
            Segment segment = segments.get(index);
            if (segment instanceof TextSegment part) out.append(part.text());
            else if (segment instanceof LineBreakSegment) out.append('\n');
            else if (segment instanceof ListSegment list) {
                if (!out.isEmpty() && out.charAt(out.length() - 1) != '\n') out.append('\n');
                for (int item = 0; item < list.items().size(); item++) {
                    if (item > 0) out.append('\n');
                    out.append(list.kind() == ListKind.ORDERED ? (item + 1) + ". " : "• ");
                    appendPlain(list.items().get(item), out);
                }
                if (index < segments.size() - 1) out.append('\n');
            } else {
                throw new IllegalStateException("Conversation Placeholders must be resolved before rendering");
            }
        }
    }

    /** Replaces every Conversation Placeholder with prose in the same formatting (ADR-0110). */
    public ConversationText withValues(Map<Value, String> values) {
        return withValues(values, (ref, key) -> "");
    }

    /**
     * Also resolves Story values (ADR-0137) for the conversing player. The resolved text is prose:
     * the renderer escapes it like authored text, so a value never becomes MiniMessage.
     */
    public ConversationText withValues(Map<Value, String> values, BiFunction<StoryRef, String, String> story) {
        return new ConversationText(resolve(segments, values, story));
    }

    public boolean readsStory() {
        return segments.stream().anyMatch(segment -> segment instanceof StoryValueSegment
            || segment instanceof ListSegment list && list.items().stream().flatMap(List::stream).anyMatch(StoryValueSegment.class::isInstance));
    }

    private static List<Segment> resolve(List<Segment> source, Map<Value, String> values, BiFunction<StoryRef, String, String> story) {
        List<Segment> resolved = new ArrayList<>(source.size());
        for (Segment segment : source) {
            Segment next = switch (segment) {
                case ValueSegment placeholder -> {
                    String text = values.get(placeholder.value());
                    if (text == null) throw new IllegalArgumentException("Missing Conversation Placeholder value: " + placeholder.value());
                    yield TextSegment.text(text, placeholder.decorations(), placeholder.paint());
                }
                case StoryValueSegment value -> TextSegment.text(
                    java.util.Objects.requireNonNullElse(story.apply(value.ref(), value.key()), ""), value.decorations(), value.paint());
                case ListSegment list -> new ListSegment(list.kind(),
                    list.items().stream().map(item -> resolve(item, values, story)).toList());
                default -> segment;
            };
            // Rejoin the prose a placeholder was compiled out of, so one rainbow stays one gradient.
            if (next instanceof TextSegment text && text.text().isEmpty()) continue;
            if (next instanceof TextSegment text && !resolved.isEmpty() && resolved.getLast() instanceof TextSegment previous
                && previous.decorations().equals(text.decorations()) && java.util.Objects.equals(previous.paint(), text.paint())) {
                resolved.set(resolved.size() - 1, TextSegment.text(previous.text() + text.text(), text.decorations(), text.paint()));
            } else {
                resolved.add(next);
            }
        }
        return resolved;
    }

    public sealed interface Segment permits TextSegment, ValueSegment, StoryValueSegment, LineBreakSegment, ListSegment {}

    /** A closed Conversation Placeholder slot; surfaces only ever receive resolved text. */
    public record ValueSegment(Value value, Decorations decorations, Paint paint) implements Segment {
        public ValueSegment {
            java.util.Objects.requireNonNull(value, "value");
            decorations = decorations == null ? Decorations.NONE : decorations;
        }
    }

    public enum Value { PLAYER, NPC }

    /** A Story Variable or External Value slot (ADR-0137); resolved per player like a placeholder. */
    public record StoryValueSegment(StoryRef ref, String key, Decorations decorations, Paint paint) implements Segment {
        public StoryValueSegment {
            java.util.Objects.requireNonNull(ref, "ref");
            java.util.Objects.requireNonNull(key, "key");
            decorations = decorations == null ? Decorations.NONE : decorations;
        }
    }

    public enum StoryRef { VARIABLE, EXTERNAL }

    public record TextSegment(String text, Decorations decorations, Paint paint) implements Segment {
        public TextSegment {
            text = text == null ? "" : text;
            decorations = decorations == null ? Decorations.NONE : decorations;
        }

        public static TextSegment text(String text, Decorations decorations, Paint paint) {
            return new TextSegment(text, decorations, paint);
        }
    }

    public record LineBreakSegment() implements Segment {
        public static final LineBreakSegment INSTANCE = new LineBreakSegment();
    }

    public record ListSegment(ListKind kind, List<List<Segment>> items) implements Segment {
        public ListSegment {
            items = items.stream().map(item -> {
                if (item.stream().anyMatch(ListSegment.class::isInstance)) {
                    throw new IllegalArgumentException("Nested Conversation Text lists are unsupported");
                }
                return List.copyOf(item);
            }).toList();
        }
    }

    public enum ListKind { ORDERED, UNORDERED }

    public record Decorations(
        boolean bold,
        boolean italic,
        boolean underline,
        boolean strikethrough
    ) {
        public static final Decorations NONE = new Decorations(false, false, false, false);
    }

    public record Paint(PaintKind kind, List<String> colors) {
        public Paint {
            colors = List.copyOf(colors);
        }
    }

    public enum PaintKind { SOLID, RAINBOW }
}
