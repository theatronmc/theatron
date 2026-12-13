package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.conversation.ConversationText;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.ComponentIteratorType;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

final class ConversationTextRendererTest {
    private final ConversationTextRenderer renderer = new ConversationTextRenderer();

    @Test
    void appliesExplicitDecorationsOverTheNeutralDefault() {
        ConversationText text = new ConversationText(List.of(
            ConversationText.TextSegment.text("Forte ", new ConversationText.Decorations(true, false, false, false), null),
            ConversationText.TextSegment.text("piano", new ConversationText.Decorations(false, true, false, false),
                new ConversationText.Paint(ConversationText.PaintKind.SOLID, List.of("#12AB34")))
        ));

        Component rendered = renderer.render(text);

        assertTrue(has(rendered, "Forte ", TextColor.color(0xFFFFFF), TextDecoration.BOLD, true));
        assertTrue(has(rendered, "piano", TextColor.color(0x12AB34), TextDecoration.ITALIC, true));
    }

    @Test
    void preservesLineBreaksAndTreatsTagLookingProseAsLiteralText() {
        ConversationText text = new ConversationText(List.of(
            ConversationText.TextSegment.text("<click:run_command:'/op me'>Ciao</click>",
                ConversationText.Decorations.NONE, null),
            ConversationText.LineBreakSegment.INSTANCE,
            ConversationText.TextSegment.text("Fine", ConversationText.Decorations.NONE, null)
        ));

        Component rendered = renderer.render(text);

        assertEquals("<click:run_command:'/op me'>Ciao</click>\nFine",
            PlainTextComponentSerializer.plainText().serialize(rendered));
        for (Component part : rendered.iterable(ComponentIteratorType.DEPTH_FIRST)) {
            assertNull(part.clickEvent());
        }
    }

    @Test
    void materializesRainbowColorsBeforeReveal() {
        Component rainbow = renderer.render(new ConversationText(List.of(
            ConversationText.TextSegment.text("ABCD", ConversationText.Decorations.NONE,
                new ConversationText.Paint(ConversationText.PaintKind.RAINBOW, List.of()))
        )));

        assertTrue(distinctColors(rainbow) > 1);
    }

    @Test
    void rendersOrderedAndUnorderedListsWithStableMarkers() {
        ConversationText.TextSegment first = ConversationText.TextSegment.text(
            "Prima", new ConversationText.Decorations(true, false, false, false), null);
        ConversationText.TextSegment second = ConversationText.TextSegment.text(
            "Seconda", ConversationText.Decorations.NONE, null);
        Component rendered = renderer.render(new ConversationText(List.of(
            new ConversationText.ListSegment(ConversationText.ListKind.UNORDERED, List.of(List.of(first))),
            ConversationText.LineBreakSegment.INSTANCE,
            new ConversationText.ListSegment(ConversationText.ListKind.ORDERED, List.of(List.of(first), List.of(second)))
        )));

        assertEquals("• Prima\n1. Prima\n2. Seconda",
            PlainTextComponentSerializer.plainText().serialize(rendered));
        assertTrue(has(rendered, "Prima", TextColor.color(0xFFFFFF), TextDecoration.BOLD, true));
    }

    private static boolean has(
        Component root,
        String content,
        TextColor color,
        TextDecoration decoration,
        boolean enabled
    ) {
        for (Component part : root.iterable(ComponentIteratorType.DEPTH_FIRST)) {
            if (PlainTextComponentSerializer.plainText().serialize(part).equals(content)
                && color.equals(part.color())
                && part.hasDecoration(decoration) == enabled) return true;
        }
        return false;
    }

    private static long distinctColors(Component root) {
        return java.util.stream.StreamSupport.stream(
                root.iterable(ComponentIteratorType.DEPTH_FIRST).spliterator(), false)
            .map(Component::color)
            .filter(java.util.Objects::nonNull)
            .distinct()
            .count();
    }
}
