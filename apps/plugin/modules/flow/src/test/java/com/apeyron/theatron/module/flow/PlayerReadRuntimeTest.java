package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.player.PlayerReadContract;
import org.bukkit.Bukkit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class PlayerReadRuntimeTest {
    @BeforeEach void start() { MockBukkit.mock(); }
    @AfterEach void stop() { MockBukkit.unmock(); }

    @Test void healthReadsRawFractionalFreshAndDeadOnlineZero() {
        var player = MockBukkit.getMock().addPlayer();
        try (var runtime = new PlayerReadRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread)) {
            player.setHealth(7.25);
            assertEquals(7.25, runtime.health(player.getUniqueId()));
            player.setHealth(3.5);
            assertEquals(3.5, runtime.health(player.getUniqueId()));
            player.setHealth(0);
            assertTrue(player.isOnline());
            assertTrue(player.isDead());
            assertEquals(0.0, runtime.health(player.getUniqueId()));
        }
    }

    @Test void nameReadsTheProfileNameAndRefusesNullOrUnavailablePlayers() {
        var player = MockBukkit.getMock().addPlayer("Steve");
        try (var runtime = new PlayerReadRuntime(Bukkit::getPlayer, Bukkit::isPrimaryThread)) {
            assertEquals("Steve", runtime.name(player.getUniqueId()));
            assertThrows(IllegalArgumentException.class, () -> runtime.name(null));
            assertThrows(IllegalStateException.class, () -> runtime.name(UUID.randomUUID()));
            runtime.close();
            assertThrows(IllegalStateException.class, () -> runtime.name(player.getUniqueId()));
        }
    }

    @Test void healthRejectsNullBeforeLookupAndUnavailableLifetimeOrThreadWithoutZeroFallback() {
        try (var runtime = new PlayerReadRuntime(id -> { fail("Null ID reached Paper"); return null; }, () -> true)) {
            assertThrows(IllegalArgumentException.class, () -> runtime.health(null));
        }
        var player = spy(MockBukkit.getMock().addPlayer());
        var thread = new AtomicBoolean(true);
        try (var runtime = new PlayerReadRuntime(id -> id.equals(player.getUniqueId()) ? player : null, thread::get)) {
            assertThrows(IllegalStateException.class, () -> runtime.health(UUID.randomUUID()));
            doReturn(false).when(player).isOnline();
            assertThrows(IllegalStateException.class, () -> runtime.health(player.getUniqueId()));
            doReturn(true).when(player).isOnline();
            thread.set(false);
            try { assertThrows(IllegalStateException.class, () -> runtime.health(player.getUniqueId())); }
            finally { thread.set(true); }
            runtime.close();
            assertThrows(IllegalStateException.class, () -> runtime.health(player.getUniqueId()));
            verify(player, never()).getHealth();
        }
    }

    @Test void healthRechecksCloseThreadAndOnlineAfterPaperCallback() {
        for (String retirement : new String[]{"close", "thread", "offline"}) {
            var player = spy(MockBukkit.getMock().addPlayer());
            var thread = new AtomicBoolean(true);
            var reached = new AtomicBoolean();
            try (var runtime = new PlayerReadRuntime(id -> player, thread::get)) {
                doAnswer(invocation -> {
                    reached.set(true);
                    switch (retirement) {
                        case "close" -> runtime.close();
                        case "thread" -> thread.set(false);
                        case "offline" -> doReturn(false).when(player).isOnline();
                    }
                    return 7.25;
                }).when(player).getHealth();
                try {
                    assertThrows(IllegalStateException.class, () -> runtime.health(player.getUniqueId()));
                    assertTrue(reached.get());
                } finally { thread.set(true); }
            }
        }
    }

    @Test void healthPropagatesPaperFailureAndLaterReadRecovers() {
        var player = spy(MockBukkit.getMock().addPlayer());
        var failure = new IllegalStateException("Paper health unavailable");
        doThrow(failure).doReturn(4.25).when(player).getHealth();
        try (var runtime = new PlayerReadRuntime(id -> player, () -> true)) {
            assertSame(failure, assertThrows(IllegalStateException.class, () -> runtime.health(player.getUniqueId())));
            assertEquals(4.25, runtime.health(player.getUniqueId()));
        }
    }

    @Test void readsRealPermissionsAndPreservesLegacyStringsExactly() {
        var player = spy(MockBukkit.getMock().addPlayer());
        var attachment = player.addAttachment(MockBukkit.createMockPlugin());
        try (var runtime = new PlayerReadRuntime(id -> id.equals(player.getUniqueId()) ? player : null, () -> true)) {
            PlayerReadContract reads = runtime;
            for (String permission : new String[]{"theatron.use", " Mixed:permission / * ", "x".repeat(128)}) {
                attachment.setPermission(permission, true);
                assertTrue(reads.hasPermission(player.getUniqueId(), permission));
                attachment.setPermission(permission, false);
                assertFalse(reads.hasPermission(player.getUniqueId(), permission));
                verify(player, times(2)).hasPermission(permission);
            }
        }
    }

    @Test void rejectsInvalidArgumentsBeforePaperLookup() {
        try (var runtime = new PlayerReadRuntime(id -> { fail("Invalid request reached Paper lookup"); return null; }, () -> true)) {
            assertThrows(IllegalArgumentException.class, () -> runtime.hasPermission(null, "theatron.use"));
            for (String permission : new String[]{null, "", " \t\n", "x".repeat(129)})
                assertThrows(IllegalArgumentException.class, () -> runtime.hasPermission(UUID.randomUUID(), permission));
        }
    }

    @Test void missingOfflineWrongThreadAndClosedNeverBecomeDeniedPermission() {
        var player = spy(MockBukkit.getMock().addPlayer());
        var serverThread = new AtomicBoolean(true);
        var runtime = new PlayerReadRuntime(id -> id.equals(player.getUniqueId()) ? player : null, serverThread::get);
        assertThrows(IllegalStateException.class, () -> runtime.hasPermission(UUID.randomUUID(), "theatron.use"));
        doReturn(false).when(player).isOnline();
        assertThrows(IllegalStateException.class, () -> runtime.hasPermission(player.getUniqueId(), "theatron.use"));
        doReturn(true).when(player).isOnline();
        serverThread.set(false);
        assertThrows(IllegalStateException.class, () -> runtime.hasPermission(player.getUniqueId(), "theatron.use"));
        serverThread.set(true);
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.hasPermission(player.getUniqueId(), "theatron.use"));
        verify(player, never()).hasPermission(anyString());
    }

    @Test void reentrantCloseInsidePaperPermissionCallbackInvalidatesResult() {
        var player = spy(MockBukkit.getMock().addPlayer());
        var callbackReached = new AtomicBoolean();
        try (var runtime = new PlayerReadRuntime(id -> player, Bukkit::isPrimaryThread)) {
            doAnswer(invocation -> {
                callbackReached.set(true);
                runtime.close();
                return true;
            }).when(player).hasPermission("theatron.use");
            assertThrows(IllegalStateException.class, () -> runtime.hasPermission(player.getUniqueId(), "theatron.use"));
            assertTrue(callbackReached.get());
        }
    }

    @Test void rechecksThreadAndPlayerAvailabilityAfterPaperPermissionCallback() {
        for (boolean loseThread : new boolean[]{true, false}) {
            var player = spy(MockBukkit.getMock().addPlayer());
            var serverThread = new AtomicBoolean(true);
            var callbackReached = new AtomicBoolean();
            var online = new AtomicBoolean(true);
            doAnswer(invocation -> online.get()).when(player).isOnline();
            try (var runtime = new PlayerReadRuntime(id -> player, serverThread::get)) {
                doAnswer(invocation -> {
                    callbackReached.set(true);
                    if (loseThread) serverThread.set(false);
                    else online.set(false);
                    return true;
                }).when(player).hasPermission("theatron.use");
                try {
                    assertThrows(IllegalStateException.class, () -> runtime.hasPermission(player.getUniqueId(), "theatron.use"));
                    assertTrue(callbackReached.get());
                } finally {
                    serverThread.set(true);
                }
            }
        }
    }
}
