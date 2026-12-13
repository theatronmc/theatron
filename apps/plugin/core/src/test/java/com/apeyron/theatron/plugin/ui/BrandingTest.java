package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.api.chat.ChatPresentation;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class BrandingTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void kernelChatVocabularyUsesTheSharedPresentation() {
        assertEquals(ChatPresentation.success("Connected"), Branding.ok("Connected"));
        assertEquals(ChatPresentation.warning("Restart required"), Branding.warn("Restart required"));
        assertEquals(ChatPresentation.error("Link failed"), Branding.fail("Link failed"));
        assertEquals(ChatPresentation.info("Connecting"), Branding.progress("Connecting"));
        assertEquals(ChatPresentation.detail("Server", "<red>literal</red>"),
            Branding.kv("Server", "<red>literal</red>"));
        assertEquals(ChatPresentation.step(1, "Open the dashboard"),
            Branding.step(1, "Open the dashboard"));
    }

    @Test
    void kernelBannerIsAReadableBoldHeading() {
        Component banner = Branding.bannerLine();

        assertEquals("✦ THEATRON", PLAIN.serialize(banner));
        assertEquals(ChatPresentation.heading("THEATRON"), banner);
    }
}
