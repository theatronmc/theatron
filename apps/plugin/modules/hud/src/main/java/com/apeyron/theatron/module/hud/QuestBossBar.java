package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.quest.QuestRuntime;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import net.kyori.adventure.bossbar.BossBar;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

/** Event-driven Quest bar, independent of the HUD's transparent dialogue channel. Main thread only. */
final class QuestBossBar implements AutoCloseable {
    private final Map<UUID, Owned> bars = new HashMap<>();

    void render(Player player, QuestRuntime.PlayerProjection projection) {
        Owned previous = bars.get(player.getUniqueId());
        String retained = previous != null && projection.trackedQuest().map(q -> q.key().equals(previous.view.questKey())).orElse(false)
            ? previous.view.objectiveKey() : null;
        View view = project(projection, retained).orElse(null);
        if (view == null) { clear(player); return; }
        Component title = QuestSidebar.styled(view.title(), projection.trackedQuest().orElseThrow().sidebarFormat().active());
        BossBar.Color color = BossBar.Color.valueOf(view.color().toUpperCase(Locale.ROOT));
        if (previous == null) {
            BossBar bar = BossBar.bossBar(title, view.progress(), color, BossBar.Overlay.PROGRESS);
            bars.put(player.getUniqueId(), new Owned(bar, view));
            player.showBossBar(bar);
        } else {
            previous.bar.name(title).progress(view.progress()).color(color);
            bars.put(player.getUniqueId(), new Owned(previous.bar, view));
        }
    }

    static Optional<View> project(QuestRuntime.PlayerProjection projection, String retained) {
        return projection.trackedQuest().filter(q -> q.status() == QuestRuntime.Status.ACTIVE && q.sidebarFormat().bossBar() != null)
            .flatMap(quest -> {
                var objective = quest.objectives().stream().filter(o -> !o.completed() && o.key().equals(retained)).findFirst()
                    .or(() -> quest.objectives().stream().filter(o -> !o.completed()).findFirst())
                    .or(() -> quest.objectives().stream().findFirst());
                return objective.map(line -> new View(quest.key(), line.key(), line.text(),
                    (float) (quest.sidebarFormat().bossBar().mode().equals("quest") ? quest.overallProgress() : QuestRuntime.objectiveProgress(line)),
                    quest.sidebarFormat().bossBar().color()));
            });
    }

    void discard(UUID playerId) { bars.remove(playerId); }
    private void clear(Player player) {
        Owned owned = bars.get(player.getUniqueId());
        if (owned != null) { player.hideBossBar(owned.bar); bars.remove(player.getUniqueId()); }
    }
    @Override public void close() {
        for (UUID playerId : java.util.List.copyOf(bars.keySet())) {
            Player player = Bukkit.getPlayer(playerId);
            if (player == null) discard(playerId); else clear(player);
        }
    }
    record View(String questKey, String objectiveKey, String title, float progress, String color) {}
    private record Owned(BossBar bar, View view) {}
}
