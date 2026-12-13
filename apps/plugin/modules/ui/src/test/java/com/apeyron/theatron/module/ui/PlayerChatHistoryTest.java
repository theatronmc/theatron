package com.apeyron.theatron.module.ui;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class PlayerChatHistoryTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void retainsTheNewestHundredMessagesInOriginalOrder() {
        PlayerChatHistory history = new PlayerChatHistory();
        IntStream.range(0, 105).forEach(index -> history.remember(Component.text("message-" + index)));

        assertEquals(100, history.all().size());
        assertEquals("message-5", PLAIN.serialize(history.all().getFirst()));
        assertEquals("message-104", PLAIN.serialize(history.all().getLast()));
    }

    @Test
    void exposesOnlyTheNewestTwelveMessagesForTheActiveFrame() {
        PlayerChatHistory history = new PlayerChatHistory();
        IntStream.range(0, 20).forEach(index -> history.remember(Component.text("message-" + index)));

        List<Component> recent = history.recent();
        assertEquals(12, recent.size());
        assertEquals("message-8", PLAIN.serialize(recent.getFirst()));
        assertEquals("message-19", PLAIN.serialize(recent.getLast()));
    }

    @Test
    void composesTheActiveHistoryAsOneChatMessage() {
        PlayerChatHistory history = new PlayerChatHistory();
        history.remember(Component.text("first"));
        history.remember(Component.text("second"));

        String rendered = PLAIN.serialize(history.composeActive(Component.text("dialogue")));

        assertEquals("no-index", rendered.substring(0, "no-index".length()));
        assertEquals(106, rendered.indexOf("first"));
        assertEquals("first\nsecond\n\n\n\ndialogue", rendered.substring(106));
    }

    @Test
    void composesClearPaddingAndRestoredHistoryAsOneMessage() {
        PlayerChatHistory history = new PlayerChatHistory();
        history.remember(Component.text("first"));
        history.remember(Component.text("second"));

        String restored = PLAIN.serialize(history.composeRestore());

        assertEquals(98, restored.indexOf("first"));
        assertEquals("first\nsecond", restored.substring(98));
    }

    @Test
    void restoreMessagesAreNotMarkedAsSyntheticDialogue() {
        PlayerChatHistory history = new PlayerChatHistory();
        history.remember(Component.text("first"));

        String restored = PLAIN.serialize(history.composeRestore());

        assertEquals(false, restored.startsWith("no-index"));
    }
}
