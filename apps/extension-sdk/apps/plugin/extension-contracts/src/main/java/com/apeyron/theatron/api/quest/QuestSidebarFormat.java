package com.apeyron.theatron.api.quest;

import java.util.Objects;
import java.util.Set;

/** Visual styling only; Quest progress and visibility remain projection-owned. */
public record QuestSidebarFormat(TextStyle title, TextStyle active, TextStyle completed, TextStyle progress,
                                 int titleGap, int objectiveGap, BossBarFormat bossBar) {
    public QuestSidebarFormat(TextStyle title, TextStyle active, TextStyle completed, TextStyle progress, int titleGap, int objectiveGap) {
        this(title, active, completed, progress, titleGap, objectiveGap, null);
    }
    public QuestSidebarFormat(TextStyle title, TextStyle active, TextStyle completed, TextStyle progress) {
        this(title, active, completed, progress, 0, 0);
    }
    public static final QuestSidebarFormat DEFAULT = new QuestSidebarFormat(
        new TextStyle("#FFAA00", Set.of("bold")), new TextStyle("#FFFFFF", Set.of()),
        new TextStyle("#AAAAAA", Set.of()), new TextStyle("#FFAA00", Set.of()));

    public QuestSidebarFormat {
        Objects.requireNonNull(title);
        Objects.requireNonNull(active);
        Objects.requireNonNull(completed);
        Objects.requireNonNull(progress);
        if (titleGap < 0 || titleGap > 3 || objectiveGap < 0 || objectiveGap > 3)
            throw new IllegalArgumentException("Invalid sidebar spacing");
    }

    public record BossBarFormat(String mode, String color) {
        public BossBarFormat {
            if (!Set.of("objective", "quest").contains(mode)
                || !Set.of("green", "blue", "red", "purple", "pink", "white").contains(color))
                throw new IllegalArgumentException("Invalid Quest boss bar");
        }
    }

    public record TextStyle(String color, Set<String> decorations) {
        public TextStyle {
            if (color == null || !color.matches("#[0-9A-Fa-f]{6}")) throw new IllegalArgumentException("Invalid sidebar color");
            color = color.toUpperCase(java.util.Locale.ROOT);
            decorations = Set.copyOf(decorations);
            if (!Set.of("bold", "italic", "underline", "strikethrough").containsAll(decorations))
                throw new IllegalArgumentException("Invalid sidebar decoration");
        }
    }
}
