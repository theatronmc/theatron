package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.*;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.google.gson.JsonObject;
import io.papermc.paper.chat.ChatRenderer;
import io.papermc.paper.event.player.AsyncChatEvent;
import java.io.File;
import java.util.*;
import java.util.function.Consumer;
import java.util.logging.Logger;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Bukkit;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.scoreboard.Team;
import org.junit.jupiter.api.*;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import static org.junit.jupiter.api.Assertions.*;

final class PermissionPresentationRuntimeTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void wrapsTheExistingChatRendererAndRefreshesAfterInvalidation() {
        PlayerMock player = MockBukkit.getMock().addPlayer("Alex");
        FakeSource source = new FakeSource(presentation("[Admin]", ""));
        FakeContext context = new FakeContext();
        try (PermissionPresentationRuntime runtime = new PermissionPresentationRuntime(context, source)) {
            runtime.refresh(player);
            ChatRenderer previous = (sender, displayName, message, viewer) ->
                Component.text("<").append(displayName).append(Component.text("> ")).append(message);
            AsyncChatEvent event = new AsyncChatEvent(
                true, player, Set.<Audience>of(player), previous,
                Component.text("Alex"), Component.text("hello"), null);
            runtime.onChat(event);
            assertEquals("<[Admin] Alex> hello", PLAIN.serialize(
                event.renderer().render(player, Component.text("Alex"), Component.text("hello"), player)));

            source.presentation = presentation("[Owner]", "");
            source.invalidate(player.getUniqueId());
            assertEquals("[Owner] Alex", PLAIN.serialize(player.playerListName()));
            assertEquals(0, context.sentFrames);
        }
    }

    @Test
    void joinWorldChangeAndQuitUseOneRefreshAndCleanupLifecycle() throws Exception {
        PlayerMock player = MockBukkit.getMock().addPlayer("Alex");
        FakeSource source = new FakeSource(presentation("[Admin]", ""));
        PermissionPresentationRuntime runtime = new PermissionPresentationRuntime(new FakeContext(), source);
        runtime.onJoin(new PlayerJoinEvent(player, Component.empty()));
        assertEquals("[Admin] Alex", PLAIN.serialize(player.playerListName()));

        source.presentation = presentation("[Owner]", "");
        runtime.onWorldChange(new PlayerChangedWorldEvent(player, player.getWorld()));
        assertEquals("[Owner] Alex", PLAIN.serialize(player.playerListName()));
        runtime.onQuit(new PlayerQuitEvent(
            player, Component.empty(), PlayerQuitEvent.QuitReason.DISCONNECTED));
        assertEquals("Alex", PLAIN.serialize(player.playerListName()));

        EventHandler chat = PermissionPresentationRuntime.class
            .getMethod("onChat", AsyncChatEvent.class).getAnnotation(EventHandler.class);
        assertTrue(chat.ignoreCancelled());
        runtime.close();
    }

    @Test
    void leavesExternalTabAndScoreboardOwnersUntouchedAndCleansUpOwnedState() {
        PlayerMock player = MockBukkit.getMock().addPlayer("Alex");
        FakeSource source = new FakeSource(presentation("[Admin]", "★"));
        Team external = Bukkit.getScoreboardManager().getMainScoreboard().registerNewTeam("nicknames");
        external.addEntry(player.getName());

        PermissionPresentationRuntime runtime = new PermissionPresentationRuntime(new FakeContext(), source);
        runtime.refresh(player);
        assertSame(external, Bukkit.getScoreboardManager().getMainScoreboard().getEntryTeam(player.getName()));
        assertEquals("[Admin] Alex ★", PLAIN.serialize(player.playerListName()));

        player.playerListName(Component.text("Nickname"));
        source.presentation = presentation("[Owner]", "");
        runtime.refresh(player);
        assertEquals("Nickname", PLAIN.serialize(player.playerListName()));

        external.removeEntry(player.getName());
        external.unregister();
        runtime.refresh(player);
        Team owned = Bukkit.getScoreboardManager().getMainScoreboard().getEntryTeam(player.getName());
        assertNotNull(owned);
        assertTrue(owned.getName().startsWith("thp_"));
        runtime.close();
        assertEquals("Nickname", PLAIN.serialize(player.playerListName()));
        assertNull(Bukkit.getScoreboardManager().getMainScoreboard().getEntryTeam(player.getName()));
    }

    @Test
    void playersWithTheSamePresentationReuseOneNamespacedTeam() {
        PlayerMock first = MockBukkit.getMock().addPlayer("Alex");
        PlayerMock second = MockBukkit.getMock().addPlayer("Steve");
        FakeSource source = new FakeSource(presentation("[Admin]", ""));
        try (PermissionPresentationRuntime runtime = new PermissionPresentationRuntime(new FakeContext(), source)) {
            runtime.refresh(first);
            runtime.refresh(second);
            Team firstTeam = Bukkit.getScoreboardManager().getMainScoreboard().getEntryTeam(first.getName());
            assertNotNull(firstTeam);
            assertSame(firstTeam, Bukkit.getScoreboardManager().getMainScoreboard().getEntryTeam(second.getName()));
        }
    }

    private static PermissionPresentation presentation(String prefix, String suffix) {
        return new PermissionPresentation(
            prefix.isEmpty() ? Component.empty() : Component.text(prefix),
            suffix.isEmpty() ? Component.empty() : Component.text(suffix));
    }

    private static final class FakeSource implements PermissionPresentationSource {
        private PermissionPresentation presentation;
        private Consumer<UUID> listener = ignored -> {};
        private FakeSource(PermissionPresentation presentation) { this.presentation = presentation; }
        @Override public PermissionPresentation effectivePresentation(Player player) { return presentation; }
        @Override public Registration onInvalidated(Consumer<UUID> listener) {
            this.listener = listener;
            return () -> this.listener = ignored -> {};
        }
        void invalidate(UUID playerId) { listener.accept(playerId); }
    }

    private static final class FakeContext implements ModuleContext {
        private int sentFrames;
        private final MainThread mainThread = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delayTicks, Runnable task) { task.run(); return () -> {}; }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
        };
        @Override public String moduleId() { return "permissions"; }
        @Override public Logger logger() { return Logger.getAnonymousLogger(); }
        @Override public File dataFolder() { return new File("."); }
        @Override public ConfigurationSection config() { return new YamlConfiguration(); }
        @Override public MainThread mainThread() { return mainThread; }
        @Override public AsyncExecutor async() { return Runnable::run; }
        @Override public ListenerRegistry listeners() { return listener -> () -> {}; }
        @Override public CommandRegistry commands() { return null; }
        @Override public CapabilityRegistry capabilities() { return null; }
        @Override public RuntimeMaterializerRegistry runtimeMaterializers() { return null; }
        @Override public FrameRegistry frames() { return null; }
        @Override public ModuleRegistry modules() { return null; }
        @Override public void send(String frame) { sentFrames += 1; }
        @Override public boolean sendMapBatch(String key, List<String> frames, MapBatchDelivery delivery) { return false; }
    }
}
