package com.apeyron.theatron.module.content;

import org.bukkit.entity.Player;

/**
 * Vanilla's experience curve in exact points. A player's level and progress bar are the authority;
 * {@code getTotalExperience} is a score that drifts from them and is not used to decide anything.
 */
final class ExperiencePoints {
    private ExperiencePoints() {}

    /** Points needed to reach {@code level} from zero. */
    static long atLevel(int level) {
        long l = level;
        if (l <= 16) return l * l + 6 * l;
        if (l <= 31) return (5 * l * l - 81 * l + 720) / 2;
        return (9 * l * l - 325 * l + 4440) / 2;
    }

    /** Points in the bar between {@code level} and the next one. */
    static long toNext(int level) {
        if (level <= 15) return 2L * level + 7;
        if (level <= 30) return 5L * level - 38;
        return 9L * level - 158;
    }

    static long total(Player player) {
        return atLevel(player.getLevel()) + Math.round((double) player.getExp() * toNext(player.getLevel()));
    }

    /** Replace level and progress with exactly {@code points}. */
    static void set(Player player, long points) {
        int level = 0;
        while (atLevel(level + 1) <= points) level++;
        player.setLevel(level);
        player.setExp((float) ((points - atLevel(level)) / (double) toNext(level)));
    }
}
