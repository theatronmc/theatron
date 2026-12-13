package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.lang.reflect.Proxy;
import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class QuestEventListenerTest {
    @TempDir Path temporaryDirectory;

    @Test
    void joinBuildsAndQuitReleasesThePlayersCachedProjection() {
        StoryStateRuntime story = new StoryStateRuntime(
            temporaryDirectory.resolve("players.sqlite"), Runnable::run, () -> false);
        QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
        QuestEventListener listener = new QuestEventListener(quests);
        Player player = player();
        PlayerJoinEvent join = mock(PlayerJoinEvent.class);
        PlayerQuitEvent quit = mock(PlayerQuitEvent.class);
        when(join.getPlayer()).thenReturn(player);
        when(quit.getPlayer()).thenReturn(player);

        listener.onPlayerJoin(join);
        assertTrue(quests.cachedProjection(player.getUniqueId()).isPresent());
        listener.onPlayerQuit(quit);
        assertTrue(quests.cachedProjection(player.getUniqueId()).isEmpty());
    }

    private static Player player() {
        UUID id = UUID.randomUUID();
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> "getUniqueId".equals(method.getName()) ? id : null);
    }
}
