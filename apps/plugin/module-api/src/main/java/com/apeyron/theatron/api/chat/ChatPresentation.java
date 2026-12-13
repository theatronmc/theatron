package com.apeyron.theatron.api.chat;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.format.TextDecoration;

/** Shared, formatting-safe vocabulary for messages authored by Theatron. */
public final class ChatPresentation {
    public static final TextColor ACCENT = TextColor.fromHexString("#91f16e");

    private ChatPresentation() {}

    public enum Tone {
        SUCCESS("✔", ACCENT),
        INFO("ℹ", NamedTextColor.AQUA),
        WARNING("⚠", NamedTextColor.YELLOW),
        ERROR("✖", NamedTextColor.RED);

        private final String marker;
        private final TextColor color;

        Tone(String marker, TextColor color) {
            this.marker = marker;
            this.color = color;
        }
    }

    public static Component heading(String text) {
        return Component.text("✦ " + text, ACCENT, TextDecoration.BOLD);
    }

    public static Component success(String text) {
        return outcome("✔ ", text, Tone.SUCCESS);
    }

    public static Component info(String text) {
        return outcome("ℹ ", text, Tone.INFO);
    }

    public static Component warning(String text) {
        return outcome("⚠ ", text, Tone.WARNING);
    }

    public static Component error(String text) {
        return outcome("✖ ", text, Tone.ERROR);
    }

    public static Component detail(String label, String value) {
        return Component.text("  " + label + ": ", NamedTextColor.GRAY, TextDecoration.BOLD)
            .append(literalValue(value));
    }

    public static Component secondary(String text) {
        return Component.text("  " + text, NamedTextColor.GRAY);
    }

    public static Component step(int number, String text) {
        return Component.text("  " + number + ". ", ACCENT)
            .append(literalValue(text));
    }

    public static Component listItem(Tone tone, String label, String value) {
        return Component.text("  " + tone.marker + " ", tone.color)
            .append(Component.text(label + ": ", NamedTextColor.GRAY, TextDecoration.BOLD))
            .append(literalValue(value));
    }

    private static Component outcome(String marker, String text, Tone tone) {
        return Component.text(marker + text, tone.color, TextDecoration.BOLD);
    }

    private static Component literalValue(String value) {
        return Component.text(String.valueOf(value), NamedTextColor.WHITE)
            .decoration(TextDecoration.BOLD, false);
    }
}
