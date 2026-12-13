package com.apeyron.theatron.plugin.ui;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class DownloadProgressTest {
    private ServerMock server;
    private PluginMock plugin;

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void oneBarShowsOnlyToAdminsAndAttachesAnAdminWhoJoinsMidBatch() {
        PlayerMock admin = server.addPlayer("Admin");
        admin.addAttachment(plugin, "theatron.admin", true);
        PlayerMock player = server.addPlayer("Player");
        var progress = new DownloadProgress(plugin);

        progress.begin(3, 18, "content");
        progress.update(62, 100);
        server.getScheduler().performOneTick();

        assertEquals(1, admin.getBossBars().size());
        assertEquals(0, player.getBossBars().size());
        assertTrue(admin.getBossBars().iterator().next().name().toString()
            .contains("Installazione 3/18 · content  62%"));

        PlayerMock joiningAdmin = new PlayerMock(server, "LateAdmin");
        joiningAdmin.addAttachment(plugin, "theatron.admin", true);
        server.addPlayer(joiningAdmin);
        assertEquals(1, joiningAdmin.getBossBars().size());

        progress.close();
        server.getScheduler().performOneTick();
        assertEquals(0, admin.getBossBars().size());
        assertEquals(0, joiningAdmin.getBossBars().size());
    }

    @Test
    void shutdownAlwaysRemovesTheBar() {
        PlayerMock admin = server.addPlayer("Admin");
        admin.addAttachment(plugin, "theatron.admin", true);
        var progress = new DownloadProgress(plugin);
        progress.begin(1, 1, "content");
        server.getScheduler().performOneTick();
        assertEquals(1, admin.getBossBars().size());

        progress.shutdown();

        assertEquals(0, admin.getBossBars().size());
    }
}
