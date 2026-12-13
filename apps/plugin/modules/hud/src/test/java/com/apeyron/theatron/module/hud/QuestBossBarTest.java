package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.quest.QuestSidebarFormat;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class QuestBossBarTest {
    @Test void ownsOneBarUpdatesInPlaceAndRemovesItWhenTrackingEnds() {
        var shown = new java.util.ArrayList<net.kyori.adventure.bossbar.BossBar>();
        var hidden = new java.util.ArrayList<net.kyori.adventure.bossbar.BossBar>();
        var playerId = java.util.UUID.randomUUID();
        var player = (org.bukkit.entity.Player) java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
            new Class<?>[]{org.bukkit.entity.Player.class}, (proxy, method, args) -> {
                if (method.getName().equals("getUniqueId")) return playerId;
                if (method.getName().equals("showBossBar")) shown.add((net.kyori.adventure.bossbar.BossBar) args[0]);
                if (method.getName().equals("hideBossBar")) hidden.add((net.kyori.adventure.bossbar.BossBar) args[0]);
                return null;
            });
        var renderer = new QuestBossBar();
        var projection = quest("objective", List.of(new QuestRuntime.ObjectiveLine("a", "Objective", false, 3, 10)));
        renderer.render(player, projection);
        renderer.render(player, projection);
        assertEquals(1, shown.size());
        assertEquals(0.3f, shown.getFirst().progress(), 0.0001f);
        renderer.render(player, new QuestRuntime.PlayerProjection(Optional.empty(), 2));
        renderer.render(player, new QuestRuntime.PlayerProjection(Optional.empty(), 2));
        assertEquals(shown, hidden);
    }

    @Test void selectsAnUnfinishedObjectiveAndUsesItsTitleInBothModes() {
        var objectives = List.of(new QuestRuntime.ObjectiveLine("done", "Completed", true, 1, 1),
            new QuestRuntime.ObjectiveLine("kills", "Kill zombies", false, 3, 10));
        var single = QuestBossBar.project(quest("objective", objectives), null).orElseThrow();
        assertEquals("Kill zombies", single.title());
        assertEquals(0.3f, single.progress(), 0.0001f);
        var whole = QuestBossBar.project(quest("quest", objectives), null).orElseThrow();
        assertEquals("Kill zombies", whole.title());
        assertEquals(0.65f, whole.progress(), 0.0001f);
        var original = quest("quest", objectives).trackedQuest().orElseThrow();
        var withHiddenObjectives = new QuestRuntime.TrackedQuest(original.key(), original.alias(), original.title(), original.status(),
            original.completionDisplay(), original.objectives(), original.revision(), original.sidebarFormat(), 0.2);
        assertEquals(0.2f, QuestBossBar.project(new QuestRuntime.PlayerProjection(Optional.of(withHiddenObjectives), 1), null).orElseThrow().progress(), 0.0001f);
        assertTrue(QuestBossBar.project(new QuestRuntime.PlayerProjection(Optional.empty(), 2), null).isEmpty());
    }

    @Test void keepsSelectedObjectiveUntilItCompletesAndHandlesEmptyQuests() {
        var lines = List.of(new QuestRuntime.ObjectiveLine("first", "First", false, 0, 1),
            new QuestRuntime.ObjectiveLine("selected", "Selected", false, 9, 10));
        assertEquals("selected", QuestBossBar.project(quest("objective", lines), "selected").orElseThrow().objectiveKey());
        assertTrue(QuestBossBar.project(quest("quest", List.of()), null).isEmpty());
        assertThrows(IllegalArgumentException.class, () -> new QuestSidebarFormat.BossBarFormat("quest", "yellow"));
    }

    private QuestRuntime.PlayerProjection quest(String mode, List<QuestRuntime.ObjectiveLine> objectives) {
        var d = QuestSidebarFormat.DEFAULT;
        var format = new QuestSidebarFormat(d.title(), d.active(), d.completed(), d.progress(), 0, 0,
            new QuestSidebarFormat.BossBarFormat(mode, "green"));
        return new QuestRuntime.PlayerProjection(Optional.of(new QuestRuntime.TrackedQuest("quest:test", "test", "Quest",
            QuestRuntime.Status.ACTIVE, Optional.empty(), objectives, 1, format)), 1);
    }
}
