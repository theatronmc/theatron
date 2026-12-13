package com.apeyron.theatron.plugin.ui;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class LinkFeedbackMessagesTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void successfulLinkUsesAHeadingAndReadableFactList() {
        List<Component> messages = LinkFeedback.successMessages(
            "Server <red>literal</red>",
            "https://engine.example.test",
            "ready",
            "unavailable");

        assertEquals(6, messages.size());
        assertEquals("✔ Connected to Theatron", PLAIN.serialize(messages.getFirst()));
        assertTrue(messages.getFirst().hasDecoration(TextDecoration.BOLD));
        assertEquals("  Server: Server <red>literal</red>", PLAIN.serialize(messages.get(1)));
        assertEquals("  Engine: https://engine.example.test", PLAIN.serialize(messages.get(2)));
        assertEquals("  NPC: ready", PLAIN.serialize(messages.get(3)));
        assertEquals("  Map: unavailable", PLAIN.serialize(messages.get(4)));
        assertFalse(messages.stream().map(PLAIN::serialize).anyMatch(line -> line.contains("<red>literal</red>")
            && !line.equals("  Server: Server <red>literal</red>")));
    }

    @Test
    void failedLinkSeparatesTheOutcomeFromItsActionableReason() {
        List<Component> messages = LinkFeedback.failureMessages("connection refused");

        assertEquals(3, messages.size());
        assertEquals("✖ Couldn't connect to Theatron", PLAIN.serialize(messages.getFirst()));
        assertEquals("  Reason: connection refused", PLAIN.serialize(messages.get(1)));
        assertEquals("  Run /theatron status once that's sorted.", PLAIN.serialize(messages.get(2)));
    }
}
