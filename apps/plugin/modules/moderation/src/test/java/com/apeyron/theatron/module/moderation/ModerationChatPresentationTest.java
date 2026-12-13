package com.apeyron.theatron.module.moderation;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ModerationChatPresentationTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void muteNoticesAreExplicitFormattedEnglishOutcomes() {
        Component muted = ModerationRuntime.muteNotice(true);
        Component unmuted = ModerationRuntime.muteNotice(false);
        Component blocked = ModerationRuntime.mutedChatBlocked();

        assertEquals("✖ You have been muted.", PLAIN.serialize(muted));
        assertEquals(NamedTextColor.RED, muted.color());
        assertTrue(muted.hasDecoration(TextDecoration.BOLD));
        assertEquals("✔ You are no longer muted.", PLAIN.serialize(unmuted));
        assertEquals("⚠ You are muted. Your message was not sent.", PLAIN.serialize(blocked));
    }
}
