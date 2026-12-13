package com.apeyron.theatron.plugin.ui;

import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ExtensionRestartNoticeTest {
    private ServerMock server;
    private PluginMock plugin;
    private final AtomicBoolean pending = new AtomicBoolean(true);

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
        server.getPluginManager().registerEvents(new ExtensionRestartNotice(pending::get, "theatron.admin"), plugin);
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void anAdminJoiningWhileExtensionsWaitForARestartIsToldInTheBrandedVoice() {
        PlayerMock admin = new PlayerMock(server, "Admin");
        admin.addAttachment(plugin, "theatron.admin", true);
        server.addPlayer(admin);

        List<String> lines = drain(admin);
        assertTrue(lines.get(0).contains("THEATRON"), lines.toString());
        assertTrue(lines.stream().anyMatch(line -> line.contains("load at the next server restart")), lines.toString());
    }

    @Test
    void playersAndAdminsWithNothingPendingHearNothing() {
        server.addPlayer("Player");
        assertEquals(List.of(), drain(server.getPlayer(0)));

        pending.set(false);
        PlayerMock admin = new PlayerMock(server, "Admin");
        admin.addAttachment(plugin, "theatron.admin", true);
        server.addPlayer(admin);
        assertEquals(List.of(), drain(admin));
    }

    private static List<String> drain(PlayerMock player) {
        List<String> lines = new ArrayList<>();
        for (var message = player.nextComponentMessage(); message != null; message = player.nextComponentMessage()) {
            lines.add(PlainTextComponentSerializer.plainText().serialize(message));
        }
        return lines;
    }
}
