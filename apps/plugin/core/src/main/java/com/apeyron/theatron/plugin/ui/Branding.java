package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.api.chat.ChatPresentation;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.format.TextDecoration;

import java.util.List;

/**
 * The one place that owns how Theatron speaks in game.
 *
 * <p>Before this, the plugin's chat and console copy was ~20 inline
 * {@code Component.text(..., NamedTextColor.X)} calls scattered across {@code TheatronPlugin},
 * each choosing its own colour, plus a hand-padded box-drawing block in {@code onEnable}.
 * Centralising them means the accent, the shapes, and future copy refinements are each a
 * one-file change.
 *
 * <h2>The accent is the product's accent</h2>
 *
 * Lime {@code #91f16e} — the sRGB green of ADR-0027, the exact value the dashboard and the
 * transactional emails use. Adventure downsamples it to the nearest legacy colour for old
 * clients on its own, so there is <b>no {@code §} code anywhere</b> in this class.
 *
 * <h2>The width rule, and why it is load-bearing</h2>
 *
 * Minecraft's chat font is <b>not monospace</b> ({@code l} is 3px, {@code W} is 6px, a space
 * is 4px). ASCII art that assumes a fixed cell width shears on someone else's client, at
 * someone else's GUI scale — the one place we cannot see it. So the CHAT banner
 * ({@link #chatBanner()}) is a single line of plain text: the client lays it out, so nothing
 * can shear.
 *
 * <p>The CONSOLE is a different medium — monospace, unbounded width, and ADR-0016 already
 * says it is a user interface — so it gets the full block-letter wordmark
 * ({@link #consoleBanner()}), which is where the art actually lands.
 */
public final class Branding {

    private Branding() {}

    /** The product accent — the sRGB lime of ADR-0027, identical to the dashboard and the emails. */
    public static final TextColor LIME = ChatPresentation.ACCENT;

    // ---- one-liners ------------------------------------------------------

    /** {@code ✦ THEATRON} in bold lime — the header for {@code /theatron} and {@code /theatron status}. */
    public static Component bannerLine() {
        return ChatPresentation.heading("THEATRON");
    }

    /** A success line: a lime check and lime text. "Green" in the product's own green. */
    public static Component ok(String text) {
        return ChatPresentation.success(text);
    }

    /** A caution line: yellow, the colour every existing warning already uses. */
    public static Component warn(String text) {
        return ChatPresentation.warning(text);
    }

    /** A failure line: red, and — by convention at the call site — followed by the fix. */
    public static Component fail(String text) {
        return ChatPresentation.error(text);
    }

    /** A muted secondary line: the "here's what to do" under a headline. */
    public static Component hint(String text) {
        return ChatPresentation.secondary(text);
    }

    /** A live "working on it" line, in the product's lime — a progress cue, not a warning. */
    public static Component progress(String text) {
        return ChatPresentation.info(text);
    }

    /** A {@code  label:  value} row, aligned to the width {@code statusLines} already uses. */
    public static Component kv(String label, String value) {
        return ChatPresentation.detail(label, value);
    }

    /** A numbered install step, lime number, muted text — the boot "not linked yet" block. */
    public static Component step(int n, String text) {
        return ChatPresentation.step(n, text);
    }

    // ---- banners ---------------------------------------------------------

    /**
     * The chat banner: a single clean lime wordmark, no rules.
     *
     * <p>The earlier version framed it with two horizontal rules; those read as rows of dashes
     * and cluttered the message, so they are gone. What is left is one bold lime line of plain
     * text (letters, spaces, a flanking mark) — it cannot shear on a non-monospace font because
     * the client lays it out.
     */
    public static List<Component> chatBanner() {
        return List.of(
            Component.text("✦ T H E A T R O N ✦", LIME).decoration(TextDecoration.BOLD, true));
    }

    /**
     * The console banner: a block-letter {@code THEATRON} in lime.
     *
     * <p>Console output is monospace, so a fixed 5×5 block font aligns exactly and the art
     * lands as drawn. Width is fixed (47 columns) and well within a terminal; ADR-0016 makes
     * the console a first-class surface, so this is where the wordmark is allowed to be big.
     */
    public static List<Component> consoleBanner() {
        // Each row is drawn once, in lime, through getComponentLogger() (ANSI-aware). The '#'
        // is ink; spaces are gaps. Monospace guarantees the columns line up.
        String[] art = {
            "#####  #   #  #####   ###   #####  ####    ###   #   #",
            "  #    #   #  #       # #      #    #   #  #   #  ##  #",
            "  #    #####  ####   #####     #    ####   #   #  # # #",
            "  #    #   #  #      #   #     #    #  #    #   #  #  ##",
            "  #    #   #  #####  #   #     #    #   #    ###   #   #",
        };
        return List.of(
            Component.text(art[0], LIME),
            Component.text(art[1], LIME),
            Component.text(art[2], LIME),
            Component.text(art[3], LIME),
            Component.text(art[4], LIME));
    }
}
