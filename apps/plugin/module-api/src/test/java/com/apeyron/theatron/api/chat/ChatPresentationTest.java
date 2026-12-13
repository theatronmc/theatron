package com.apeyron.theatron.api.chat;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ChatPresentationTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void semanticOutcomesRemainUnderstandableWithoutColor() {
        assertEquals("✔ Ready", PLAIN.serialize(ChatPresentation.success("Ready")));
        assertEquals("ℹ Working", PLAIN.serialize(ChatPresentation.info("Working")));
        assertEquals("⚠ Check configuration", PLAIN.serialize(ChatPresentation.warning("Check configuration")));
        assertEquals("✖ Could not connect", PLAIN.serialize(ChatPresentation.error("Could not connect")));
    }

    @Test
    void semanticOutcomesUseConsistentColorAndBoldEmphasis() {
        assertOutcome(ChatPresentation.success("Ready"), ChatPresentation.ACCENT);
        assertOutcome(ChatPresentation.info("Working"), NamedTextColor.AQUA);
        assertOutcome(ChatPresentation.warning("Check configuration"), NamedTextColor.YELLOW);
        assertOutcome(ChatPresentation.error("Could not connect"), NamedTextColor.RED);
    }

    @Test
    void dynamicValuesAreRenderedLiterallyAndCannotInjectFormatting() {
        Component detail = ChatPresentation.detail("Server", "<red>operator-value</red>");

        assertEquals("  Server: <red>operator-value</red>", PLAIN.serialize(detail));
        Component value = detail.children().getLast();
        assertEquals(NamedTextColor.WHITE, value.color());
        assertFalse(value.hasDecoration(TextDecoration.BOLD));
    }

    @Test
    void listItemsHaveAVisibleMarkerAndKeepTheirValueDistinct() {
        Component item = ChatPresentation.listItem(
            ChatPresentation.Tone.WARNING,
            "Module",
            "permissions <bold>unsafe</bold>");

        assertEquals("  ⚠ Module: permissions <bold>unsafe</bold>", PLAIN.serialize(item));
        assertEquals(NamedTextColor.YELLOW, item.color());
        assertEquals(NamedTextColor.WHITE, item.children().getLast().color());
    }

    @Test
    void listSeverityNeverReliesOnColorAlone() {
        assertEquals("  ✔ Module: content", PLAIN.serialize(ChatPresentation.listItem(
            ChatPresentation.Tone.SUCCESS, "Module", "content")));
        assertEquals("  ℹ Module: content", PLAIN.serialize(ChatPresentation.listItem(
            ChatPresentation.Tone.INFO, "Module", "content")));
        assertEquals("  ⚠ Module: content", PLAIN.serialize(ChatPresentation.listItem(
            ChatPresentation.Tone.WARNING, "Module", "content")));
        assertEquals("  ✖ Module: content", PLAIN.serialize(ChatPresentation.listItem(
            ChatPresentation.Tone.ERROR, "Module", "content")));
    }

    @Test
    void headingsAndSupportingCopyHaveAConsistentHierarchy() {
        Component heading = ChatPresentation.heading("THEATRON STATUS");
        Component supporting = ChatPresentation.secondary("Run /theatron status to check again.");
        Component step = ChatPresentation.step(2, "Copy the link token");

        assertEquals("✦ THEATRON STATUS", PLAIN.serialize(heading));
        assertEquals(ChatPresentation.ACCENT, heading.color());
        assertTrue(heading.hasDecoration(TextDecoration.BOLD));
        assertEquals("  Run /theatron status to check again.", PLAIN.serialize(supporting));
        assertEquals(NamedTextColor.GRAY, supporting.color());
        assertEquals("  2. Copy the link token", PLAIN.serialize(step));
        assertEquals(ChatPresentation.ACCENT, step.color());
        assertEquals(NamedTextColor.WHITE, step.children().getLast().color());
    }

    private static void assertOutcome(Component component, net.kyori.adventure.text.format.TextColor color) {
        assertEquals(color, component.color());
        assertTrue(component.hasDecoration(TextDecoration.BOLD));
    }
}
