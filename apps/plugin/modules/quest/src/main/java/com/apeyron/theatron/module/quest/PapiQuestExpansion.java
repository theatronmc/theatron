package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestRuntime;
import me.clip.placeholderapi.expansion.PlaceholderExpansion;
import org.bukkit.OfflinePlayer;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.UUID;

/** The deliberately small, read-only PlaceholderAPI output adapter. */
final class PapiQuestExpansion extends PlaceholderExpansion {
    private static final java.util.regex.Pattern ALIAS = java.util.regex.Pattern.compile("[a-z][a-z0-9_]{0,63}");
    private final QuestRuntime quests;

    PapiQuestExpansion(QuestRuntime quests) { this.quests = quests; }
    @Override public @NotNull String getIdentifier() { return "theatron"; }
    @Override public @NotNull String getAuthor() { return "Apeyron Engineering"; }
    @Override public @NotNull String getVersion() { return "1"; }
    @Override public boolean persist() { return true; }

    @Override public @Nullable String onRequest(@Nullable OfflinePlayer player, @NotNull String parameters) {
        if (player == null) return null;
        UUID playerId = player.getUniqueId();
        if ("tracked:quest".equals(parameters)) {
            return quests.cachedProjection(playerId).flatMap(QuestRuntime.PlayerProjection::trackedQuest).map(QuestRuntime.TrackedQuest::title).orElse("");
        }
        if (parameters.startsWith("tracked:objective:")) {
            String rawIndex = parameters.substring("tracked:objective:".length());
            if (!rawIndex.matches("[1-9][0-9]*")) return null;
            int index;
            try { index = Integer.parseInt(rawIndex); } catch (NumberFormatException error) { return null; }
            if (index > 64) return null;
            return quests.cachedProjection(playerId).flatMap(QuestRuntime.PlayerProjection::trackedQuest)
                .filter(quest -> quest.objectives().size() >= index)
                .map(quest -> quest.objectives().get(index - 1).line()).orElse("");
        }
        if (parameters.startsWith("objective:")) {
            String[] parts = parameters.split(":", -1);
            if (parts.length != 3 || !ALIAS.matcher(parts[1]).matches() || !ALIAS.matcher(parts[2]).matches()) return null;
            return quests.cachedObjectiveLine(playerId, parts[1], parts[2]).orElse("");
        }
        return null;
    }
}
