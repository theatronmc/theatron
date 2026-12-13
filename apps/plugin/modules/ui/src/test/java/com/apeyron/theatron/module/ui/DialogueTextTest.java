package com.apeyron.theatron.module.ui;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class DialogueTextTest {
    @Test
    void wrapsAuthoredTextNearFortyCharactersWithoutDroppingWords() {
        assertEquals(List.of(
            "Questa frase deve restare leggibile",
            "nella chat vanilla anche quando diventa",
            "lunga."
        ), DialogueText.wrap("Questa frase deve restare leggibile nella chat vanilla anche quando diventa lunga.", 40));
    }

    @Test
    void revealsTextByGraphemeInsteadOfUtf16CodeUnit() {
        assertEquals("A👍🏽", DialogueText.prefix("A👍🏽B", 2));
    }

    @Test
    void splitsAWordThatIsWiderThanTheChatColumn() {
        assertEquals(List.of("A".repeat(40), "A".repeat(5)), DialogueText.wrap("A".repeat(45), 40));
    }

    @Test
    void preservesLeadingConsecutiveAndTrailingAuthoredBreaks() {
        Component value = Component.newline().append(Component.text("A")).appendNewline().appendNewline();

        assertEquals(List.of("", "A", "", ""), DialogueText.wrap(value, 40).stream()
            .map(PlainTextComponentSerializer.plainText()::serialize)
            .toList());
    }
}
